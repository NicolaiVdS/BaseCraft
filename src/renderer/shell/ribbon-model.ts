// Ruban décrit par des données, et registre des commandes : le document actif fournit les actions.
import {
  ALargeSmall, Layers, Maximize2, AlignCenter, AlignLeft, AlignRight, AlignStartVertical, Anchor, AppWindow, ArrowDown, ArrowDownToLine, ArrowDownZA,
  ArrowLeftToLine, ArrowRightLeft, ArrowRightToLine, ArrowUp, ArrowUpAZ, ArrowUpNarrowWide, ArrowUpToLine, Asterisk, Baseline,
  BetweenHorizontalStart, BetweenVerticalStart, Bold, BookOpen, Box, Braces, BringToFront, Brush, Cable, CalendarClock, ChartBar,
  ChartColumn, ChartPie, ChevronsDown, ChevronsUp, ChevronsUpDown, CircleDot, CircleHelp, CirclePlus, ClipboardList, ClipboardPaste, ClipboardPlus,
  CloudUpload, Code, Columns2, Columns3, Combine, Copy, Cylinder, Database, DatabaseZap, DecimalsArrowLeft, DecimalsArrowRight, Ellipsis, Eraser, Euro,
  Expand, ExternalLink, Eye, EyeOff, File, FileCode, FileCode2, FileCog, FilePen, FileSearch, FileSpreadsheet, FileText, FileType, Files,
  Fingerprint, FolderInput, FolderOutput, FoldVertical, Frame, Funnel, FunnelX, Gauge, GitCommitHorizontal, GitFork, Globe,
  GraduationCap, Grid2x2, Grid3x3, Group, Hash, Heading, Heading1, Highlighter, Image, ImagePlus, IndentDecrease, IndentIncrease, Italic,
  KeyRound, LayoutGrid, LayoutTemplate, LetterText, LifeBuoy, Link, List, ListChecks, ListFilter, ListMinus, ListOrdered, ListPlus,
  ListTree, ListX, Mails, Merge, MessageSquare, Minus, MousePointer2, Navigation, Network, Paintbrush, PaintBucket, PanelRight, PanelTop,
  Palette, Paperclip, PencilLine, PencilRuler, PenLine, Percent, PilcrowRight, Play, Plus, Printer, RectangleHorizontal, RectangleVertical,
  Redo2, RefreshCw, Replace, Rows2, Rows3, Ruler, Save, Scaling, Scan, ScanSearch, Scissors, ScrollText, Search, SendToBack,
  SeparatorHorizontal, Server, Settings, Settings2, Shapes, Sheet, ShieldCheck, Sigma, SlidersHorizontal, Sparkles, SpellCheck, Split,
  Square, SquareCheck, SquareDashed, SquareDashedMousePointer, SquareFunction, SquarePlus, SquareSplitHorizontal, SquareSplitVertical,
  StepForward, SwatchBook, Table, Table2, TableProperties, Tag, Tags, TextCursorInput, ToggleLeft, Trash, Trash2, Type, Underline,
  UnfoldVertical, Ungroup, Undo2, Wallpaper, Wand, WandSparkles, Wrench, X, Zap, ZoomIn, type LucideIcon, CheckCheck,
} from 'lucide-react';
import { ConditionalFormat } from './icons';
import type { ComboOption } from './combobox-model';
import type { ObjectKind } from '../../shared/api';
import { NO_RIBBON_CUSTOM, type RibbonCustom } from '../../shared/ribbon-custom';
import { sameView, type DocKind, type DocMode } from '../state/app-state';

// One member per line (C4): each batch appends its own line.
export type CommandId =
  | 'save'
  | 'undo'   // Quick Access Toolbar (Ribbon.tsx), with Save: no ribbon entry
  | 'redo'
  | 'viewDesign'
  | 'viewDatasheet'
  | 'createTableDesign'
  | 'primaryKey'
  | 'insertRows'
  | 'deleteRows'
  | 'newRecord'
  | 'deleteRecord'
  | 'sortAsc'
  | 'sortDesc'
  | 'sortClear'
  | 'importText'
  | 'linkBaseCraft'
  | 'linkAccess'
  | 'linkPostgreSql'
  | 'linkSqlServer'
  | 'refresh'
  | 'paste'
  | 'pasteAppend'
  | 'cut'
  | 'copy'
  | 'formatPainter'
  | 'showClipboard'
  | 'filter'
  | 'filterSelection'
  | 'filterAdvanced'
  | 'filterToggle'
  | 'recordsTotals'
  | 'spelling'
  | 'moreRecords'
  | 'find'
  | 'replace'
  | 'goTo'
  | 'selectMenu'
  | 'textFont'
  | 'textFontSize'
  | 'bullets'
  | 'numbering'
  | 'indentIncrease'
  | 'indentDecrease'
  | 'textDirection'
  | 'textBold'
  | 'textItalic'
  | 'textUnderline'
  | 'textFontColor'
  | 'textHighlight'
  | 'textBackColor'
  | 'textAlignLeft'
  | 'textAlignCenter'
  | 'textAlignRight'
  | 'datasheetGridlines'
  | 'alternateRowColor'
  | 'datasheetFormatting'
  | 'zoom'
  | 'sizeToFit'   // Home › Window (overlapping windows only)
  | 'switchWindows'
  | 'createTable'
  | 'queryWizard'
  | 'createQueryDesign'
  | 'createSqlQuery'
  | 'createForm'
  | 'createFormDesign'
  | 'createBlankForm'
  | 'formWizard'
  | 'navigationForm'
  | 'moreForms'
  | 'createReport'
  | 'createReportDesign'
  | 'createBlankReport'
  | 'reportWizard'
  | 'labels'
  | 'createMacro'
  | 'createModule'
  | 'pythonEditor'
  | 'newDataSource'
  | 'exportMerge'
  | 'importExcel'
  | 'importXml'
  | 'importAccess'
  | 'importBaseCraft'
  | 'importSqlServer'
  | 'importPostgreSql'
  | 'importOdbc'
  | 'savedImports'
  | 'linkedTableManager'
  | 'savedExports'
  | 'exportExcel'
  | 'exportText'
  | 'exportPdf'
  | 'exportAccess'
  | 'exportXml'
  | 'exportMore'
  | 'compactRepair'
  | 'runMacro'
  | 'relationships'
  | 'objectDependencies'
  | 'databaseDocumenter'
  | 'analyzePerformance'
  | 'analyzeTable'
  | 'moveToServer'
  | 'splitDatabase'
  | 'help'
  | 'contactSupport'
  | 'feedback'
  | 'showTraining'
  | 'whatsNew'
  | 'builder'
  | 'testValidationRules'
  | 'modifyLookups'
  | 'propertySheet'
  | 'indexes'
  | 'createDataMacros'
  | 'renameDeleteMacro'
  | 'addShortText'
  | 'addNumber'
  | 'addCurrency'
  | 'addDateTime'
  | 'addYesNo'
  | 'moreFields'
  | 'deleteField'
  | 'nameCaption'
  | 'defaultValue'
  | 'fieldSize'
  | 'modifyExpression'
  | 'dataType'
  | 'format'
  | 'currencyFormat'
  | 'percentFormat'
  | 'commaFormat'
  | 'increaseDecimals'
  | 'decreaseDecimals'
  | 'required'
  | 'unique'
  | 'indexed'
  | 'validation'
  | 'tableProperties'
  | 'beforeChange'
  | 'beforeDelete'
  | 'afterInsert'
  | 'afterUpdate'
  | 'afterDelete'
  | 'namedMacro'
  | 'editRelationships'
  | 'clearLayout'
  | 'relationshipReport'
  | 'addTables'
  | 'hideTable'
  | 'directRelationships'
  | 'allRelationships'
  | 'closeRelationships'
  | 'viewSql'
  | 'runQuery'
  | 'selectQuery'
  | 'makeTableQuery'
  | 'appendQuery'
  | 'updateQuery'
  | 'crosstabQuery'
  | 'deleteQuery'
  | 'unionQuery'
  | 'passThroughQuery'
  | 'insertColumns'
  | 'deleteColumns'
  | 'returnValues'
  | 'queryTotals'
  | 'parameters'
  | 'tableNames'
  | 'themes'
  | 'themeColors'
  | 'themeFonts'
  | 'select'
  | 'textBox'
  | 'label'
  | 'button'
  | 'tabControl'
  | 'hyperlink'
  | 'navigationControl'
  | 'optionGroup'
  | 'insertPageBreak'
  | 'comboBox'
  | 'line'
  | 'toggleButton'
  | 'listBox'
  | 'rectangle'
  | 'checkBox'
  | 'unboundObjectFrame'
  | 'attachment'
  | 'optionButton'
  | 'subform'
  | 'boundObjectFrame'
  | 'image'
  | 'webBrowser'
  | 'chart'
  | 'insertImage'
  | 'insertModernChart'
  | 'logo'
  | 'title'
  | 'dateTime'
  | 'addExistingFields'
  | 'tabOrder'
  | 'chartSettings'
  | 'subformInNewWindow'
  | 'viewCode'
  | 'groupSort'
  | 'reportTotals'
  | 'hideDetails'
  | 'pageNumbers'
  | 'subreportInNewWindow'
  | 'layoutGridlines'
  | 'stacked'
  | 'tabular'
  | 'removeLayout'
  | 'insertAbove'
  | 'insertBelow'
  | 'insertLeft'
  | 'insertRight'
  | 'selectLayout'
  | 'selectColumn'
  | 'selectRow'
  | 'merge'
  | 'splitVertically'
  | 'splitHorizontally'
  | 'moveUp'
  | 'moveDown'
  | 'controlMargins'
  | 'controlPadding'
  | 'anchoring'
  | 'sizeSpace'
  | 'align'
  | 'bringToFront'
  | 'sendToBack'
  | 'objectList'
  | 'selectAll'
  | 'font'
  | 'fontSize'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'fontColor'
  | 'backColor'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'backgroundImage'
  | 'conditionalFormatting'
  | 'shapeFill'
  | 'shapeOutline'
  | 'pageSize'
  | 'margins'
  | 'showMargins'
  | 'printDataOnly'
  | 'portrait'
  | 'landscape'
  | 'columns'
  | 'pageSetupDialog'
  | 'print'
  | 'previewZoom'
  | 'onePage'
  | 'twoPages'
  | 'morePages'
  | 'closePreview'
  | 'macroRun'
  | 'singleStep'
  | 'convertMacros'
  | 'convertVba'
  | 'moduleRun'
  | 'moduleStop'
  | 'moduleCompile'
  | 'moduleFind'
  | 'expandActions'
  | 'collapseActions'
  | 'expandAll'
  | 'collapseAll'
  | 'actionCatalog'
  | 'showAllActions'
  | 'viewForm'
  | 'viewPrintPreview'
  | 'saveAs'
  | 'builderSaveAs'
  | 'builderClose'
  | 'viewLayout'
  | 'viewMenu'
  | 'viewState'

export type CommandHandlers = Partial<Record<CommandId, () => void | Promise<void>>>;

/** Scope of the shell's own handlers, used when the active document does not provide the command. */
export const SHELL_SCOPE = '';
/** Scope of a modal tab's own handlers (the Query Builder), and prefix of its views' scopes: in front of it, they stand in for
 *  the shell's, which would act on the document behind. */
export const MODAL_SCOPE = 'modal:';
const registry = new Map<string, CommandHandlers>();
const listeners = new Set<() => void>();
let activeTab: string | null = null;
let context: RibbonContext = { hasBase: false, readOnly: false, mode: null, isNew: false, kind: null };
let version = 0;
let reportError: (e: unknown) => void = (e) => console.error(e);

const changed = () => { version++; listeners.forEach((l) => l()); };
const handler = (id: CommandId) => (activeTab !== null ? registry.get(activeTab)?.[id] : undefined)
  ?? registry.get(activeTab?.startsWith(MODAL_SCOPE) ? MODAL_SCOPE : SHELL_SCOPE)?.[id];

/** Registers a document's (or the shell's) handlers; returns the unregistration, which ignores a newer registration. */
export function registerCommands(tabId: string, handlers: CommandHandlers): () => void {
  const own = { ...handlers };
  registry.set(tabId, own);
  changed();
  return () => {
    if (registry.get(tabId) !== own) return;
    registry.delete(tabId);
    changed();
  };
}

/** Runs the active document's handler (else the shell's). A command without handler, or whose ribbon entry is disabled
 *  in the current context (read-only base, placeholder…), does nothing: keyboard shortcuts obey the same gating as the ribbon.
 *  Returns whether the command ran (a shortcut keeps its default action otherwise). */
export function runCommand(id: CommandId): boolean {
  const h = handler(id);
  if (!h || !commandEnabled(id, context)) return false;
  // a Format box holding a draft applies it first; the command then runs on the document that has it (one tick: the view renders it)
  if (flushBoxDrafts()) { setTimeout(() => { try { void Promise.resolve(h()).catch(reportError); } catch (e) { reportError(e); } }, 0); return true; }
  try {
    void Promise.resolve(h()).catch(reportError);
  } catch (e) {
    reportError(e);
  }
  return true;
}

/** A document's say before its view goes: a change of mode (ribbon, status bar, navigation pane), closing its tab, closing
 *  or switching the base, closing the window. Resolves false to stay (a pending row that cannot be saved, a design kept).
 *  `reason` tells a change of mode (the document stays open) from a close (the document goes); `target`: the mode a change of
 *  mode goes to (a form's Design <-> Layout views are one editor: its guard lets that switch through without asking, L2). */
export type ModeGuard = (reason: 'mode' | 'close', target?: DocMode) => boolean | Promise<boolean>;
const modeGuards = new Map<string, ModeGuard[]>();
/** Several guards on one tab (a new query's datasheet over its design) all have their say, the latest first. */
export function registerModeGuard(tabId: string, guard: ModeGuard): () => void {
  modeGuards.set(tabId, [guard, ...(modeGuards.get(tabId) ?? [])]);
  return () => {
    const rest = (modeGuards.get(tabId) ?? []).filter((g) => g !== guard);
    if (rest.length) modeGuards.set(tabId, rest); else modeGuards.delete(tabId);
  };
}
/** A tab whose content died (display error) is closed without asking: what it had registered must not hold back a later close. */
export const dropModeGuards = (tabId: string): void => { modeGuards.delete(tabId); };
/** The base runs as a Runtime (its ribbon hides the Design views). */
export const runModeNow = (): boolean => !!context.runMode;
export const modeGuard = (tabId: string): ModeGuard | undefined => {
  const list = modeGuards.get(tabId);
  if (!list) return undefined;
  if (list.length === 1) return list[0];
  return async (reason, target) => { for (const g of list) if (!(await g(reason, target))) return false; return true; };
};

/** The shell's own handler, for a document's handler that leaves the command to it (Clipboard outside the designer's surface). */
export function runShellCommand(id: CommandId): void { void Promise.resolve(registry.get(SHELL_SCOPE)?.[id]?.()).catch(reportError); }
/** Runs a command of a given tab's own handlers, whichever tab is active (the Navigation Pane acting on an open document). */
export function runCommandOn(tabId: string, id: CommandId): Promise<void> { return Promise.resolve(registry.get(tabId)?.[id]?.()) }
export function isCommandAvailable(id: CommandId): boolean { return handler(id) !== undefined; }
export function setActiveCommandTab(tabId: string | null): void { if (activeTab !== tabId) { activeTab = tabId; changed(); } }
export function setCommandContext(ctx: RibbonContext): void {
  if (JSON.stringify(ctx) !== JSON.stringify(context)) { context = { ...ctx }; changed(); }
}
const entryIn = (tabs: RibbonTab[], id: CommandId) => tabs.flatMap((t) => t.groups.flatMap((g) => g.commands)).find((c) => c.id === id);
/** Has a handler and its ribbon entry is enabled in `ctx`. The entry is the one shown in `ctx`: the same id may be a placeholder
 *  in another context (Insert Rows is done in Table Design, planned for A3 in Query Design). Run mode (B3 R10, runtime base)
 *  runs none whose entry its ribbon does not show (Create, Relationships, Table Fields…), whatever path asks. */
export function commandEnabled(id: CommandId, ctx: RibbonContext): boolean {
  const shown = entryIn(visibleTabs(ctx), id);
  if (ctx.runMode && !shown && entryIn(RIBBON, id)) return false;
  const entry = shown ?? entryIn(RIBBON, id);
  return isCommandAvailable(id) && (!entry || entry.enabled(ctx)) && commandState(id)?.enabled !== false;
}
/** Whether `id` could run now, on the active document (what `runCommand` checks). */
export const commandEnabledNow = (id: CommandId): boolean => !!handler(id) && commandEnabled(id, context);
export function setCommandErrorHandler(fn: (e: unknown) => void): void { reportError = fn; }
export function subscribeCommands(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }
export const commandsVersion = (): number => version;
/** A document's own state of a command, past its entry's rule (A3 Task 9: a query's SQL view shows SQL View pressed and
 *  Design View not, and turns Design View off when only SQL can show the query). A tab's views each register their own
 *  (a form's run view, the design behind it): they merge, the later one winning a shared id; each unregisters only its own. */
export interface BoxState {
  value: string;   // shown in the box ('' : nothing, or a selection whose values differ)
  options?: string[]; optionList?: ComboOption[] /* rich options (headings, fonts) instead of `options` */; apply?(text: string): void;   // 'combo' boxes: the list, and what a typed text (Enter) or a pick does
  /** The `apply` of the selection as it is now: a draft typed for it is applied to it, whatever is selected when the box is left. */
  bind?(): ((text: string) => void) | undefined;
  valid?(text: string): boolean;   // a typed text that applies; any other is dropped when the box is left
  note?(draft: string): { key: string; params?: Record<string, unknown> } | null;   // a message about the text being typed (not embedded, out of limits)
}
/** The Format boxes holding a typed text register here: a command, a shortcut or a close applies it first (true: something was applied). */
const boxFlushers = new Set<() => boolean>();
export function registerBoxFlush(fn: () => boolean): () => void { boxFlushers.add(fn); return () => { boxFlushers.delete(fn); }; }
export const flushBoxDrafts = (): boolean => [...boxFlushers].map((f) => f()).some(Boolean);
export interface CommandState { enabled?: boolean; active?: boolean; tip?: string /* shown on the button while it is disabled: why */; box?: BoxState }
const states = new Map<string, Partial<Record<CommandId, CommandState>>[]>();
export function registerCommandStates(tabId: string, s: Partial<Record<CommandId, CommandState>>): () => void {
  const own = { ...s };
  states.set(tabId, [...(states.get(tabId) ?? []), own]);
  changed();
  return () => {
    const rest = states.get(tabId)?.filter((x) => x !== own);
    if (!rest || rest.length === states.get(tabId)!.length) return;
    if (rest.length) states.set(tabId, rest); else states.delete(tabId);
    changed();
  };
}
const stateOf = (tabId: string, id: CommandId): CommandState | undefined =>
  states.get(tabId)?.reduce<CommandState | undefined>((acc, x) => (x[id] ? { ...acc, ...x[id] } : acc), undefined);
export const commandState = (id: CommandId): CommandState | undefined => (activeTab !== null ? stateOf(activeTab, id) : undefined);
/** The state `tabId`'s view gave a command, active or not (the navigation pane asks an open document). */
export const tabCommandState = (tabId: string, id: CommandId): CommandState | undefined => stateOf(tabId, id);

// ---------- Ruban ----------
/** isNew: the active document is not saved yet. kind: the active document's kind (null: none).
 *  builder: the Query Builder's modal tab is in front (its query is the active document). embedded: an embedded macro (R16).
 *  ribbon, runMode (B3, the base's startup options, R10): the simplified ribbon (File, Home, Print Preview only), and run mode
 *  (no Design view). Both absent: the full ribbon with Design view (keeps the JSON compare of `setCommandContext` cheap).
 *  datasheetDesign false (O1 R9): no Table Fields tab in a table's Datasheet view.
 *  linked (C1 R8): the active document is a linked table's Design view, shown read-only (its structure belongs to its file);
 *  'meta': a server link's, whose BaseCraft properties are saved in the front-end (Save, Builder). */
export interface RibbonContext { hasBase: boolean; readOnly: boolean; mode: DocMode | null; isNew: boolean; kind: DocKind | ObjectKind | null; builder?: boolean;
  embedded?: boolean; ribbon?: 'simplified'; runMode?: true; overlapping?: true; datasheetDesign?: false; linked?: true | 'meta';
  /** false: no document is open and no object is selected in the Navigation Pane: Cut, Copy and Paste have nothing to act on (shell-03). */
  hasTarget?: false;
  /** The active document is a bc_ table (Show System Objects), or none is open and the pane selects one: no view switch, copy, cut or export of it. */
  systemTable?: true }

/**
 * Ruling C11: every Access command has its entry from now on. One not delivered yet carries `planned`, the batch or stage that
 * delivers it: it shows disabled, with a tooltip naming that batch. To deliver it, a batch edits the existing entry (every
 * entry of that id shown in its context): it removes `planned`, replaces `enabled: off` with the real enable rule, and
 * registers the handler with `registerCommands` (from its document, or SHELL_SCOPE). It never adds a second entry or a second
 * CommandId member. An entry built by a gallery shared by two tabs (`controls`, `headerFooter`: A4's form tab, A5's report tab)
 * is delivered at its own tab's call site, through the helper's `done` map, e.g. `controls('A4', false, { textBox: {...} })`,
 * never by editing the helper, which builds the other batch's tab too.
 *
 * Not created ("never" in the contextual-tabs spec): Dataverse, SharePoint lists, Memo
 * Settings, Quick Styles / Change Shape / Shape Effects, Application Parts, Class Module, Add-ins, export by e-mail, Word
 * merge, Data Definition query, a report's Tab Order. Access's two web browser controls (legacy and Edge) are one control
 * here, and the Python editor stands where Access has Visual Basic, and Convert Macros to Python (D4) where Access has Convert Macros to Visual Basic. Split buttons and galleries are one button each.
 */
export type PlannedIn =
  | 'A3'
  | 'A4'
  | 'A5'
  | 'A6'
  | 'B1'
  | 'B2'
  | 'B3'
  | 'B4'
  | 'B5'
  | 'C'
  | 'D'
  | 'E'
  | 'later';

/** lg: icon above its label; sm: icon and label, stacked by three; xs: icon only, in a grid of three rows (label as tooltip). */
export interface RibbonCommand {
  id: CommandId; icon: LucideIcon; labelKey: string; size: 'lg' | 'sm' | 'xs';
  enabled(ctx: RibbonContext): boolean; active?(ctx: RibbonContext): boolean;
  visible?(ctx: RibbonContext): boolean;   // shown only in these contexts (a view the active object has, as Access's View menu)
  planned?: PlannedIn;
  /** Drawn as a box (Format tab): 'select' shows the value and opens its menu; 'combo' is edited in place (its value and what applies it
   *  come from the view's commandState `box`). Elsewhere (Quick Access Toolbar, a custom group) the command is a plain button with its menu. */
  box?: 'select' | 'combo';
  popup?: true | 'dialog';   // opens a menu, or a dialog (a field, colour choices) (aria-haspopup; aria-expanded while it is open, see setOpenPopup)
}
/** split: its views show as Affichage (Access's split button) when two or more are shown, see viewPair. */
export interface RibbonGroup {
  id: string; labelKey: string; label?: string; commands: RibbonCommand[]; visible?(ctx: RibbonContext): boolean; split?: true;
  /** Two-row groups (Format): the ids of `commands` in each row, '|' a thin separator. Absent: the buttons flow by size. */
  rows?: (CommandId | '|')[][];
}
export type RibbonTabId =
  | 'home'
  | 'create'
  | 'externalData'
  | 'design'
  | 'databaseTools'
  | 'help'
  | 'tableFields'
  | 'table'
  | 'relationshipDesign'
  | 'queryDesign'
  | 'formDesign'
  | 'reportDesign'
  | 'arrange'
  | 'format'
  | 'pageSetup'
  | 'printPreview'
  | 'macroDesign'
  | 'moduleDesign'

/** passive: shown in its context without being selected (Table Fields and Table: a datasheet keeps Home, as in Access). */
export interface RibbonTab {
  id: RibbonTabId; labelKey: string; label?: string; contextual?: boolean; passive?: boolean; visible?(ctx: RibbonContext): boolean; groups: RibbonGroup[];
}

/** The tabs of the simplified ribbon (R10), besides File: Home and the report's Print Preview. */
export const SIMPLIFIED_TABS: ReadonlySet<RibbonTabId> = new Set<RibbonTabId>(['home', 'printPreview']);

/** In front of the Query Builder, only Home and the builder's contextual tabs (Access: the document behind waits); they are the
 *  builder's own, so a simplified ribbon (the base's options) does not take them away: its Close and Save As stay reachable. */
export const visibleTabs = (ctx: RibbonContext): RibbonTab[] =>
  customizedTabs().filter((t) => (!t.visible || t.visible(ctx)) && (!ctx.builder || t.id === 'home' || !!t.contextual)
    && (ctx.ribbon !== 'simplified' || ctx.builder || SIMPLIFIED_TABS.has(t.id)));

/** C10, on a change of context (object kind or mode): entering it selects its first contextual tab; leaving it restores the tab
 *  selected before (`before`), else Home. `before` keeps the tab chosen outside the contextual tabs that took over. */
export function tabAfterContextChange(visible: RibbonTab[], s: { selected: RibbonTabId; before: RibbonTabId }): { selected: RibbonTabId; before: RibbonTabId } {
  const takes = (t: RibbonTab | undefined) => !!t?.contextual && !t.passive;
  const enter = visible.find(takes);
  if (enter) return { selected: enter.id, before: takes(RIBBON.find((t) => t.id === s.selected)) ? s.before : s.selected };
  if (visible.some((t) => t.id === s.selected)) return s;
  return { selected: visible.some((t) => t.id === s.before) ? s.before : 'home', before: s.before };
}

/** C10: the context whose change brings a contextual tab forward. A form's or report's Design and Layout views are one editor (L2, L3): switching
 *  between them keeps the tab selected (Arrange, Format). */
export const ribbonContextKey = (c: Pick<RibbonContext, 'kind' | 'mode'>): string =>
  `${c.kind}|${c.mode && sameView(c.mode, 'design') ? 'design' : c.mode}`;

const doc = (c: RibbonContext) => c.mode !== null;
const writable = (c: RibbonContext) => c.mode !== null && !c.readOnly && (!c.linked || c.linked === 'meta');
const hasBaseWritable = (c: RibbonContext) => c.hasBase && !c.readOnly;
const sheet = (c: RibbonContext) => c.mode === 'datasheet';
/** Records are shown: a datasheet, or a query (datasheet) or form in Run view. A report preview has no records to edit. */
const records = (c: RibbonContext) => sheet(c) || (c.mode === 'run' && (c.kind === 'query' || c.kind === 'form'));
const recordsWritable = (c: RibbonContext) => records(c) && !c.readOnly;
/** The Relations window has no Design or Run view. */
const switchable = (c: RibbonContext) => doc(c) && c.kind !== 'relations' && !c.systemTable;
const designWritable = (c: RibbonContext) => c.mode === 'design' && !c.readOnly && !c.linked;
const relationsWindow = (c: RibbonContext) => c.kind === 'relations';
const off = () => false;

/** A placeholder (C11): disabled, its tooltip names the batch or stage that delivers it. */
const plan = (planned: PlannedIn, id: CommandId, icon: LucideIcon, size: RibbonCommand['size'] = 'sm'): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: off, planned });
/** Table Fields (A6): writable on a table's datasheet; those that need a field are enabled by the datasheet (command state). */
const fieldCmd = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size'] = 'sm'): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: (c) => c.kind === 'table' && sheet(c) && !c.readOnly });
/** Table Design's data macro buttons (T2): a saved table, its design writable. */
const dataMacroDesign = (id: CommandId, icon: LucideIcon): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size: 'sm', enabled: (c) => designWritable(c) && !c.isNew });
/** Help tab: opens a page of the project in the browser (App registers the handler); no document needed. */
const shellOnly = () => true;
const webPage = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size'] = 'sm'): RibbonCommand => ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: shellOnly });
const group = (id: string, ...commands: RibbonCommand[]): RibbonGroup => ({ id, labelKey: `ribbon.group.${id}`, commands });
const rowsOf = (g: RibbonGroup, rows: NonNullable<RibbonGroup['rows']>): RibbonGroup => ({ ...g, rows });
const viewGroup = (...commands: RibbonCommand[]): RibbonGroup => ({ ...group('view', ...commands), split: true });
/** Affichage's main part (Access): switches between the object's data view and its layout or design view; its menu lists every view. */
export const viewPair = (kind: RibbonContext['kind']): [CommandId, CommandId] =>
  kind === 'form' ? ['viewForm', 'viewLayout'] : kind === 'report' ? ['viewState', 'viewLayout'] : ['viewDatasheet', 'viewDesign'];
const resized = (c: RibbonCommand, size: RibbonCommand['size']): RibbonCommand => ({ ...c, size });

const viewDatasheet: RibbonCommand = {
  id: 'viewDatasheet', icon: Sheet, labelKey: 'ribbon.cmd.viewDatasheet', size: 'lg', enabled: (c) => switchable(c) && (!c.isNew || c.kind === 'query' || c.kind === 'form') && c.kind !== 'macro' && c.kind !== 'module',
  visible: (c) => c.kind !== 'report' && c.kind !== 'macro' && c.kind !== 'module', // a report, a macro or a module has no datasheet (Access)
  // an object's Run view; a form's Datasheet view is its datasheet mode (M10); a report's Run view is its Print Preview
  active: (c) => sheet(c) || (c.mode === 'run' && c.kind !== 'form' && c.kind !== 'report'),
};
// A4 (spec contextual tabs 4.1): View = Form, Datasheet, Design, as in Access.
const viewForm: RibbonCommand = {
  id: 'viewForm', icon: AppWindow, labelKey: 'ribbon.cmd.viewForm', size: 'lg', enabled: (c) => c.kind === 'form' && switchable(c),   // a new form runs unsaved (as a query)
  visible: (c) => c.kind === 'form',
  active: (c) => c.kind === 'form' && c.mode === 'run',
};
// A5 Task 12 (spec contextual tabs 4.4): a report's View is Print Preview and Design (it has no datasheet).
const viewPrintPreview: RibbonCommand = {
  id: 'viewPrintPreview', icon: Eye, labelKey: 'ribbon.cmd.viewPrintPreview', size: 'lg', enabled: (c) => c.kind === 'report' && switchable(c),
  visible: (c) => c.kind === 'report',
  active: (c) => c.kind === 'report' && c.mode === 'run',
};
// Mode État (Access's Report view): the report's data, every page under the other; a saved report, as the print preview
const viewState: RibbonCommand = {
  id: 'viewState', icon: ScrollText, labelKey: 'ribbon.cmd.viewState', size: 'lg', enabled: (c) => c.kind === 'report' && switchable(c),
  visible: (c) => c.kind === 'report', active: (c) => c.kind === 'report' && c.mode === 'state',
};
// L2 (formulaires), L3 (états) : le mode Page d'un objet enregistré ; sa vue l'éteint quand son AllowLayoutView vaut false (état de commande).
const hasLayout = (c: RibbonContext) => c.kind === 'form' || c.kind === 'report';
const viewLayout: RibbonCommand = {
  id: 'viewLayout', icon: LayoutTemplate, labelKey: 'ribbon.cmd.viewLayout', size: 'lg', enabled: (c) => hasLayout(c) && switchable(c) && !c.isNew,
  visible: (c) => hasLayout(c) && !c.runMode,   // le mode Exécution n'a pas non plus de mode Page (R10)
  active: (c) => hasLayout(c) && c.mode === 'layout',
};
const viewDesign: RibbonCommand = { id: 'viewDesign', icon: PencilRuler, labelKey: 'ribbon.cmd.viewDesign', size: 'lg', enabled: switchable, visible: (c) => !c.runMode, active: (c) => c.mode === 'design' };
// Shift+F9 (Access's Requery): the active document reads its data again; enabled only when it registered a handler.
const refresh: RibbonCommand = { id: 'refresh', icon: RefreshCw, labelKey: 'ribbon.cmd.refresh', size: 'sm', enabled: (c) => c.mode === 'datasheet' || c.mode === 'run' };

// SQL View of a query (Home > Views and the Query Design tab: same id = same entry)
const viewSql: RibbonCommand = { id: 'viewSql', icon: Code, labelKey: 'ribbon.cmd.viewSql', size: 'lg', enabled: (c) => c.kind === 'query' && (c.mode === 'design' || c.mode === 'run'), visible: (c) => c.kind === 'query', active: off };

// Entries shown in several tabs (same id in one context = same entry).
// the form and report designers register the handler and the armed state (useFormatPainter); the selection decides when it is enabled
const formatPainter: RibbonCommand = { id: 'formatPainter', icon: Paintbrush, labelKey: 'ribbon.cmd.formatPainter', size: 'sm', enabled: (c) => formOrReportDesign(c) && !c.readOnly, active: off };
// Alternate Row Color: delivered in the form and report designers (Format > Background, the AlternateBackColor of the Detail or of a group); the datasheet's own is another batch
// (disabled there: its enable rule is the designers'). The same entry in both tabs: one id, one rule.
const alternateRowColor: RibbonCommand = { id: 'alternateRowColor', icon: Rows3, labelKey: 'ribbon.cmd.alternateRowColor', size: 'xs', popup: 'dialog', enabled: (c) => formOrReportDesign(c) && !c.readOnly };   // a colour palette
// Quadrillage: the datasheet's view state (DatasheetView toggles both lines); active is read from it, this fallback is never on
/** Home › Text Formatting on a datasheet: the view's font and the alignment of its columns (the datasheet registers them). */
const sheetText = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size'] = 'xs'): RibbonCommand => ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: sheet });
const sheetToggle = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ ...sheetText(id, icon), active: () => false });
// A6: the rich text box of a form in Form view registers these (only while it has the focus); a datasheet keeps its own meaning
const richText = (c: RibbonContext) => sheet(c) || (c.mode === 'run' && c.kind === 'form');
const richToggle = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ ...sheetToggle(id, icon), enabled: richText });
const richOnly = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ id, icon, labelKey: `ribbon.cmd.${id}`, size: 'xs', enabled: (c) => c.mode === 'run' && c.kind === 'form', active: () => false });
const datasheetGridlines: RibbonCommand = { id: 'datasheetGridlines', icon: Grid3x3, labelKey: 'ribbon.cmd.datasheetGridlines', size: 'xs', enabled: sheet, active: () => false };
// D1 Task 9: the Immediate window (a design module: a runtime base registers no handler)
const pythonEditor: RibbonCommand = { id: 'pythonEditor', icon: Code, labelKey: 'ribbon.cmd.pythonEditor', size: 'sm', enabled: (c) => c.hasBase };
// Access offers it in Database Tools, Table Design and Table (relationshipsGroup).
const relationships: RibbonCommand = { id: 'relationships', icon: Network, labelKey: 'ribbon.cmd.relationships', size: 'lg', enabled: (c) => c.hasBase };
const objectDependencies: RibbonCommand = { id: 'objectDependencies', icon: GitFork, labelKey: 'ribbon.cmd.objectDependencies', size: 'lg', enabled: (c) => c.hasBase };
const modifyLookups = plan('later', 'modifyLookups', ListChecks);   // Table Design's; Table Fields has its own (T1)
const exportExcel: RibbonCommand = { id: 'exportExcel', icon: FileSpreadsheet, labelKey: 'ribbon.cmd.exportExcel', size: 'lg', enabled: (c) => c.hasBase && !c.systemTable };
// A6 Task 1: the active datasheet, a report's Print Preview or the Navigation Pane's selection register the handler.
const exportText: RibbonCommand = { id: 'exportText', icon: FileText, labelKey: 'ribbon.cmd.exportText', size: 'lg', enabled: (c) => c.hasBase && !c.systemTable };
// A5 Task 9: the report preview registers it; nothing is written into the base, so a read-only base keeps it.
const exportPdf: RibbonCommand = { id: 'exportPdf', icon: FileType, labelKey: 'ribbon.cmd.exportPdf', size: 'lg', enabled: (c) => c.hasBase && !c.systemTable };
// F5: a choice of formats (HTML document); the datasheet, the report's Print Preview or the Navigation Pane's selection registers the handler
const exportMore: RibbonCommand = { id: 'exportMore', icon: Ellipsis, labelKey: 'ribbon.cmd.exportMore', size: 'sm', enabled: (c) => c.hasBase && !c.systemTable };
// F1: Access's data XML; F4: the saved exports of the base (no write needed to list or run them)
const exportXml: RibbonCommand = { id: 'exportXml', icon: FileCode, labelKey: 'ribbon.cmd.exportXml', size: 'sm', enabled: (c) => c.hasBase && !c.systemTable };
const relationshipsGroup = group('relationships', relationships, objectDependencies);
// A5 Task 12: Design view and Print Preview save the page setup into the definition (a read-only base cannot).
const pageSize: RibbonCommand = { id: 'pageSize', icon: File, labelKey: 'ribbon.cmd.pageSize', size: 'lg', popup: true, enabled: writable };
const margins: RibbonCommand = { id: 'margins', icon: Scan, labelKey: 'ribbon.cmd.margins', size: 'lg', popup: true, enabled: writable };
const printDataOnly: RibbonCommand = { id: 'printDataOnly', icon: Sheet, labelKey: 'ribbon.cmd.printDataOnly', size: 'sm', enabled: (c) => c.mode === 'design' && c.kind === 'report', active: () => false };   // the designer's Page Setup; its state is registered by the view
// Print Data Only in Print Preview: a toggle of the preview's own state (ReportPreviewView, its states map sets `active`)
const printPreviewDataOnly: RibbonCommand = { id: 'printDataOnly', icon: Sheet, labelKey: 'ribbon.cmd.printDataOnly', size: 'sm', enabled: doc, active: () => false };
// Afficher les marges: a toggle of the report designer's own state (ReportDesignView); its states map sets `active`
const showMargins: RibbonCommand = { id: 'showMargins', icon: SquareDashed, labelKey: 'ribbon.cmd.showMargins', size: 'sm', enabled: (c) => editorOf('report')(c) };
// A5 Task 8: Print Preview (the report's Run view) delivers these; Design view registers its own handlers (Task 12).
const pageSetupDialog: RibbonCommand = { id: 'pageSetupDialog', icon: Settings2, labelKey: 'ribbon.cmd.pageSetupDialog', size: 'lg', enabled: writable };
const previewCmd = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ id, icon, labelKey: `ribbon.cmd.${id}`, size: 'lg', enabled: doc });
// pressed: the page's orientation (the view's registerCommandStates)
const pageLayoutGroup = group('pageLayout', { id: 'portrait', icon: RectangleVertical, labelKey: 'ribbon.cmd.portrait', size: 'lg', enabled: writable, active: off },
  { id: 'landscape', icon: RectangleHorizontal, labelKey: 'ribbon.cmd.landscape', size: 'lg', enabled: writable, active: off },
  { id: 'columns', icon: Columns2, labelKey: 'ribbon.cmd.columns', size: 'lg', enabled: writable }, pageSetupDialog);

/** Entries a batch delivers in its own tab, in place of a shared gallery's placeholders (C11). */
type Delivered = Partial<Record<CommandId, RibbonCommand>>;
/** The controls gallery: delivered with the form designer (A4) and the report designer (A5); a report has no Navigation Control. */
const controls = (owner: PlannedIn, report: boolean, done: Delivered = {}) => group('controls', ...<RibbonCommand[]>[
  plan(owner, 'select', MousePointer2, 'xs'), plan(owner, 'textBox', TextCursorInput, 'xs'), plan(owner, 'label', LetterText, 'xs'),
  plan(owner, 'button', RectangleHorizontal, 'xs'), plan(owner, 'tabControl', PanelTop, 'xs'), plan(owner, 'hyperlink', Link, 'xs'),
  ...(report ? [] : [plan(owner, 'navigationControl', Navigation, 'xs')]),
  plan(owner, 'optionGroup', Group, 'xs'), plan(owner, 'insertPageBreak', SeparatorHorizontal, 'xs'), plan(owner, 'comboBox', ChevronsUpDown, 'xs'),
  plan(owner, 'line', Minus, 'xs'), plan(owner, 'toggleButton', ToggleLeft, 'xs'), plan(owner, 'listBox', List, 'xs'),
  plan(owner, 'rectangle', Square, 'xs'), plan(owner, 'checkBox', SquareCheck, 'xs'), plan('later', 'unboundObjectFrame', Frame, 'xs'),
  plan('later', 'attachment', Paperclip, 'xs'), plan(owner, 'optionButton', CircleDot, 'xs'), plan(owner, 'subform', AppWindow, 'xs'),
  plan('later', 'boundObjectFrame', Box, 'xs'), plan(owner, 'image', Image, 'xs'), plan('later', 'webBrowser', Globe, 'xs'),
  plan('later', 'chart', ChartColumn, 'xs'), { ...plan('later', 'insertImage', ImagePlus), popup: true }, { ...plan('later', 'insertModernChart', ChartBar), popup: true },
].map((c) => done[c.id] ?? c));
const headerFooter = (owner: PlannedIn, done: Delivered = {}) =>
  [plan(owner, 'logo', Image), plan(owner, 'title', Heading1), plan(owner, 'dateTime', CalendarClock)].map((c) => done[c.id] ?? c);
const designOf = (kind: RibbonContext['kind']) => (c: RibbonContext) => c.mode === 'design' && c.kind === kind;
/** A Query Design command that edits the grid (A3 Task 8). */
const grid = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size']): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: (c) => designWritable(c) && c.kind === 'query' });
/** Query Type (B4 Task 8): pressed for the design's kind (QueryDesignView's command states). */
const queryKind = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size']): RibbonCommand => ({ ...grid(id, icon, size), active: off });
const macroCmd = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size'] = 'sm'): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: designOf('macro') });
const namedMacro = (c: RibbonContext) => designOf('macro')(c) && !c.embedded;
/** Un formulaire (L2) ou un état (L3) en mode Création ou Page : un seul éditeur, les mêmes onglets contextuels. */
const editorOf = (kind: RibbonContext['kind']) => (c: RibbonContext) => c.kind === kind && (c.mode === 'design' || c.mode === 'layout');
const inDesign = (c: RibbonContext) => c.mode === 'design';
const formEditor = editorOf('form');
const reportEditor = editorOf('report');
const formOrReportDesign = (c: RibbonContext) => formEditor(c) || reportEditor(c);
const designerWritable = (c: RibbonContext) => formOrReportDesign(c) && !c.readOnly;
// F2 : la galerie des thèmes s'ouvre aussi en lecture seule (pour regarder) ; ses actions se désactivent d'elles-mêmes.
const themesGroup = group('themes', { id: 'themes', icon: Palette, labelKey: 'ribbon.cmd.themes', size: 'lg', popup: true, enabled: formOrReportDesign },
  { id: 'themeColors', icon: SwatchBook, labelKey: 'ribbon.cmd.themeColors', size: 'sm', popup: true, enabled: formOrReportDesign }, { id: 'themeFonts', icon: Type, labelKey: 'ribbon.cmd.themeFonts', size: 'sm', popup: true, enabled: formOrReportDesign });
const reportDesignWritable = (c: RibbonContext) => designOf('report')(c) && !c.readOnly;
/** Les éléments d'en-tête et de pied (L3c) : les sections du document, donc aussi en mode Page. */
const reportHeaderWritable = (c: RibbonContext) => reportEditor(c) && !c.readOnly;
/** A5 Task 12: the report's controls gallery — the tools of the band designer, in Design and Layout view (L3b); the controls the engine does not draw stay for later. */
const reportControl = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ id, icon, labelKey: `ribbon.cmd.${id}`, size: 'xs', enabled: reportHeaderWritable });
/** F3 : Insérer une image ouvre la galerie d'images (aussi en lecture seule, pour regarder) ; choisir une image arme l'outil Image. */
const insertImageCmd: RibbonCommand = { id: 'insertImage', icon: ImagePlus, labelKey: 'ribbon.cmd.insertImage', size: 'sm', popup: true, enabled: formOrReportDesign };
/** F4 : Insérer un graphique moderne ouvre la liste des types et arme l'outil Graphique ; réservé à la Création d'un objet modifiable. */
const insertModernChartCmd: RibbonCommand = { id: 'insertModernChart', icon: ChartBar, labelKey: 'ribbon.cmd.insertModernChart', size: 'sm', popup: true,
  enabled: (c) => inDesign(c) && designerWritable(c) };
/** F4 : Paramètres du graphique ; la vue n'enregistre le gestionnaire que si un graphique est sélectionné (sinon grisé). */
const chartSettingsCmd: RibbonCommand = { id: 'chartSettings', icon: ChartPie, labelKey: 'ribbon.cmd.chartSettings', size: 'sm', enabled: formOrReportDesign };
const REPORT_CONTROLS: Delivered = {
  insertImage: insertImageCmd, insertModernChart: insertModernChartCmd,
  select: reportControl('select', MousePointer2), textBox: reportControl('textBox', TextCursorInput), label: reportControl('label', LetterText),
  insertPageBreak: reportControl('insertPageBreak', SeparatorHorizontal), comboBox: reportControl('comboBox', ChevronsUpDown), line: reportControl('line', Minus),
  rectangle: reportControl('rectangle', Square), checkBox: reportControl('checkBox', SquareCheck), optionButton: reportControl('optionButton', CircleDot),
  toggleButton: reportControl('toggleButton', ToggleLeft), image: reportControl('image', Image), subform: reportControl('subform', AppWindow),
  button: reportControl('button', RectangleHorizontal), tabControl: reportControl('tabControl', PanelTop), optionGroup: reportControl('optionGroup', Group),
  listBox: reportControl('listBox', List), hyperlink: reportControl('hyperlink', Link), attachment: reportControl('attachment', Paperclip),
};
/** Arrange › layout commands (dispositions): handlers exist only when applicable, so a missing handler greys the command. */
const layoutCmd = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size']): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled: designerWritable });

const layoutPopupCmd = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ ...layoutCmd(id, icon, 'lg'), popup: true });

/** Arrange › Sizing & Ordering (A4): the designer's handlers come from `designerCommands`. `sizeSpace` is always registered (Snap to Grid
 *  works without a selection); `align`, `bringToFront` and `sendToBack` only with a selection. */
const arrangeCmd = (id: CommandId, icon: LucideIcon, popup?: true): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size: 'lg', enabled: designerWritable, ...(popup ? { popup } : {}) });
/** Format (A4, Task 5b): the view's handlers write the selected controls' properties (`formatCommands`); the menus are FormatPopup;
 *  forms (A4) and reports (A5, docKind 'report': the report's defaults) register them. */
const formatCmd = (id: CommandId, icon: LucideIcon, size: RibbonCommand['size'] = 'sm', popup?: RibbonCommand['popup'], enabled = designerWritable): RibbonCommand =>
  ({ id, icon, labelKey: `ribbon.cmd.${id}`, size, enabled, ...(popup ? { popup } : {}) });
/** Format's toggles (Bold, Italic, Underline, the alignments): pressed when the selection has it (the view's registerCommandStates, FormatBoxes). */
const pressable = (id: CommandId, icon: LucideIcon): RibbonCommand => ({ ...formatCmd(id, icon, 'xs'), active: off });
const formEditorWritable = (c: RibbonContext) => formEditor(c) && !c.readOnly;   // dont la galerie : Création et Page (L2b)
/** A gallery's own placeholders, delivered in place (same id, icon and size): `planned` removed, the real enable rule. */
const delivered = (placeholders: RibbonCommand[], ids: CommandId[], enabled: RibbonCommand['enabled']): Delivered =>
  Object.fromEntries(placeholders.filter((c) => ids.includes(c.id)).map(({ planned: _planned, ...c }) => [c.id, { ...c, enabled }]));
// the 15 stage-A controls and the Toggle Button (form-ribbon.ts GALLERY_TOOLS): the next click in a section places it, as with the Toolbox
const FORM_CONTROLS: CommandId[] = ['select', 'textBox', 'label', 'button', 'tabControl', 'optionGroup', 'insertPageBreak', 'comboBox', 'line',
  'listBox', 'rectangle', 'checkBox', 'optionButton', 'subform', 'image', 'toggleButton', 'attachment'];

export const RIBBON: RibbonTab[] = [
  {
    id: 'home', labelKey: 'ribbon.tab.home', groups: [
      viewGroup(viewForm, viewState, viewPrintPreview, viewDatasheet, viewLayout, viewSql, viewDesign),
      group('clipboard', { id: 'paste', icon: ClipboardPaste, labelKey: 'ribbon.cmd.paste', size: 'lg', enabled: (c) => hasBaseWritable(c) && c.hasTarget !== false },
        { id: 'pasteAppend', icon: ClipboardPlus, labelKey: 'ribbon.cmd.pasteAppend', size: 'sm', enabled: (c) => sheet(c) && !c.readOnly },
        { id: 'cut', icon: Scissors, labelKey: 'ribbon.cmd.cut', size: 'sm', enabled: (c) => hasBaseWritable(c) && c.hasTarget !== false && !c.systemTable },
        { id: 'copy', icon: Copy, labelKey: 'ribbon.cmd.copy', size: 'sm', enabled: (c) => c.hasBase && c.hasTarget !== false && !c.systemTable }, formatPainter,
        { id: 'showClipboard', icon: ClipboardList, labelKey: 'ribbon.cmd.showClipboard', size: 'sm', enabled: shellOnly }),
      group('sort',
        // filter = criterion for the column (Access's Filter); filterSelection and filterAdvanced open their menu.
        { id: 'filter', icon: Funnel, labelKey: 'ribbon.cmd.filter', size: 'lg', enabled: records, popup: true },
        { id: 'sortAsc', icon: ArrowUpAZ, labelKey: 'ribbon.cmd.sortAsc', size: 'sm', enabled: records },
        { id: 'sortDesc', icon: ArrowDownZA, labelKey: 'ribbon.cmd.sortDesc', size: 'sm', enabled: records },
        { id: 'sortClear', icon: Eraser, labelKey: 'ribbon.cmd.sortClear', size: 'sm', enabled: records },
        { id: 'filterSelection', icon: ListFilter, labelKey: 'ribbon.cmd.filterSelection', size: 'sm', enabled: records, popup: true },
        { id: 'filterAdvanced', icon: SlidersHorizontal, labelKey: 'ribbon.cmd.filterAdvanced', size: 'sm', enabled: (c) => records(c) || c.kind === 'filter', popup: true },
        { id: 'filterToggle', icon: FunnelX, labelKey: 'ribbon.cmd.filterToggle', size: 'sm', enabled: records }),
      group('records',
        refresh,
        { id: 'newRecord', icon: Plus, labelKey: 'ribbon.cmd.newRecord', size: 'sm', enabled: recordsWritable },
        { id: 'save', icon: Save, labelKey: 'ribbon.cmd.save', size: 'sm', enabled: writable },
        { id: 'deleteRecord', icon: Trash2, labelKey: 'ribbon.cmd.deleteRecord', size: 'sm', enabled: recordsWritable },
        { id: 'recordsTotals', icon: Sigma, labelKey: 'ribbon.cmd.recordsTotals', size: 'sm', enabled: sheet, active: () => false }, { id: 'spelling', icon: SpellCheck, labelKey: 'ribbon.cmd.spelling', size: 'sm', enabled: sheet }, { id: 'moreRecords', icon: Ellipsis, labelKey: 'ribbon.cmd.moreRecords', size: 'sm', enabled: sheet, popup: true }),
      // A6 Task 8: the table and query datasheets register Find, Go To and Select (Replace: later)
      group('find', { id: 'find', icon: Search, labelKey: 'ribbon.cmd.find', size: 'lg', enabled: records }, { id: 'replace', icon: Replace, labelKey: 'ribbon.cmd.replace', size: 'sm', enabled: (c) => (sheet(c) || (c.mode === 'run' && c.kind === 'form')) && !c.readOnly },
        { id: 'goTo', icon: ArrowRightToLine, labelKey: 'ribbon.cmd.goTo', size: 'sm', enabled: records, popup: true },
        { id: 'selectMenu', icon: MousePointer2, labelKey: 'ribbon.cmd.selectMenu', size: 'sm', enabled: records, popup: true }),
      // Access shows it with overlapping windows only (the document tabs have no windows to size or switch)
      { ...group('window',
        { id: 'sizeToFit', icon: Maximize2, labelKey: 'ribbon.cmd.sizeToFit', size: 'lg', enabled: (c) => !!c.overlapping && c.kind === 'form' },
        { id: 'switchWindows', icon: Layers, labelKey: 'ribbon.cmd.switchWindows', size: 'lg', enabled: (c) => !!c.overlapping && c.hasBase, popup: true }),
        visible: (c) => !!c.overlapping },
      group('textFormatting',
        { ...sheetText('textFont', Type, 'sm'), popup: true }, { ...sheetText('textFontSize', ALargeSmall, 'sm'), popup: true },
        richOnly('bullets', List), richOnly('numbering', ListOrdered), richOnly('indentIncrease', IndentIncrease),
        richOnly('indentDecrease', IndentDecrease), richOnly('textDirection', PilcrowRight), richToggle('textBold', Bold),
        richToggle('textItalic', Italic), richToggle('textUnderline', Underline), { ...sheetText('textFontColor', Baseline), enabled: richText, popup: true },
        { ...richOnly('textHighlight', Highlighter), popup: true }, { ...sheetText('textBackColor', PaintBucket), popup: true }, sheetToggle('textAlignLeft', AlignLeft),
        sheetToggle('textAlignCenter', AlignCenter), sheetToggle('textAlignRight', AlignRight), datasheetGridlines,
        alternateRowColor, sheetText('datasheetFormatting', Settings2)),
      group('zoom', { id: 'zoom', icon: ZoomIn, labelKey: 'ribbon.cmd.zoom', size: 'lg', enabled: sheet }),
    ],
  },
  {
    id: 'create', labelKey: 'ribbon.tab.create', groups: [
      group('tables',
        { id: 'createTable', icon: Table, labelKey: 'ribbon.cmd.createTable', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createTableDesign', icon: TableProperties, labelKey: 'ribbon.cmd.createTableDesign', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly }),
      group('queries', { id: 'queryWizard', icon: WandSparkles, labelKey: 'ribbon.cmd.queryWizard', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createQueryDesign', icon: FileSearch, labelKey: 'ribbon.cmd.createQueryDesign', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createSqlQuery', icon: FileCode, labelKey: 'ribbon.cmd.createSqlQuery', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly }),
      group('forms', { id: 'createForm', icon: AppWindow, labelKey: 'ribbon.cmd.createForm', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createFormDesign', icon: LayoutTemplate, labelKey: 'ribbon.cmd.createFormDesign', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        // Access opens it in Layout view (later): BaseCraft opens a new unbound form in Design view, the Field List shown
        { id: 'createBlankForm', icon: Square, labelKey: 'ribbon.cmd.createBlankForm', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'formWizard', icon: WandSparkles, labelKey: 'ribbon.cmd.formWizard', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }, { id: 'navigationForm', icon: Navigation, labelKey: 'ribbon.cmd.navigationForm', size: 'sm', popup: 'dialog', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'moreForms', icon: LayoutGrid, labelKey: 'ribbon.cmd.moreForms', size: 'sm', popup: 'dialog', enabled: (c) => c.hasBase && !c.readOnly }),
      group('reports', { id: 'createReport', icon: ScrollText, labelKey: 'ribbon.cmd.createReport', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createReportDesign', icon: Ruler, labelKey: 'ribbon.cmd.createReportDesign', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createBlankReport', icon: File, labelKey: 'ribbon.cmd.createBlankReport', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'reportWizard', icon: WandSparkles, labelKey: 'ribbon.cmd.reportWizard', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }, { id: 'labels', icon: Tags, labelKey: 'ribbon.cmd.labels', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }),
      group('macrosCode', { id: 'createMacro', icon: Zap, labelKey: 'ribbon.cmd.createMacro', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'createModule', icon: FileCode2, labelKey: 'ribbon.cmd.createModule', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }, pythonEditor),
    ],
  },
  {
    id: 'externalData', labelKey: 'ribbon.tab.externalData', groups: [
      // Access's External Data: one New Data Source menu (side lists From File, From Database, From Online Services, From Other Sources; ExternalDataMenus.tsx)
      // holds what were buttons; they stay commands (test ids cmd-<id> on the menu entries, Quick Access Toolbar, handlers) but are not drawn in the group.
      group('import',
        ...([
          { id: 'importExcel', icon: FileSpreadsheet }, { id: 'importXml', icon: FileCode }, { id: 'importText', icon: FileText },
          { id: 'linkBaseCraft', icon: DatabaseZap }, { id: 'linkAccess', icon: Database }, { id: 'linkPostgreSql', icon: Cylinder }, { id: 'linkSqlServer', icon: Server },
          { id: 'importAccess', icon: Database }, { id: 'importBaseCraft', icon: DatabaseZap }, { id: 'importSqlServer', icon: Server }, { id: 'importPostgreSql', icon: Cylinder },
          { id: 'importOdbc', icon: Cable },
        ] as const).map((x): RibbonCommand => ({ id: x.id, icon: x.icon, labelKey: `ribbon.cmd.${x.id}`, size: 'sm', visible: () => false, enabled: (c) => c.hasBase && !c.readOnly })),
        { id: 'newDataSource', icon: DatabaseZap, labelKey: 'ribbon.cmd.newDataSource', size: 'lg', popup: true, enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'savedImports', icon: FolderInput, labelKey: 'ribbon.cmd.savedImports', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'linkedTableManager', icon: Link, labelKey: 'ribbon.cmd.linkedTableManager', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }),
      group('export', { id: 'savedExports', icon: FolderOutput, labelKey: 'ribbon.cmd.savedExports', size: 'lg', enabled: (c) => c.hasBase }, exportExcel, exportText, exportPdf,
        { id: 'exportAccess', icon: Database, labelKey: 'ribbon.cmd.exportAccess', size: 'sm', enabled: (c) => c.hasBase },   // the whole base, as File > Save As > Access Database
        // Word's mail merge is for tables and queries (a form or a report has no data file of its own to merge)
        { id: 'exportMerge', icon: Mails, labelKey: 'ribbon.cmd.exportMerge', size: 'sm', enabled: (c) => c.hasBase && !c.systemTable && c.kind !== 'form' && c.kind !== 'report' },
        exportXml, exportMore),
    ],
  },
  {
    id: 'databaseTools', labelKey: 'ribbon.tab.databaseTools', groups: [
      group('tools', { id: 'compactRepair', icon: Wrench, labelKey: 'ribbon.cmd.compactRepair', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly }),
      group('macro', resized(pythonEditor, 'lg'), { id: 'runMacro', icon: Play, labelKey: 'ribbon.cmd.runMacro', size: 'lg', enabled: (c) => c.hasBase }),
      relationshipsGroup,
      group('analyze', { id: 'databaseDocumenter', icon: BookOpen, labelKey: 'ribbon.cmd.databaseDocumenter', size: 'sm', enabled: (c) => c.hasBase }, { id: 'analyzePerformance', icon: Gauge, labelKey: 'ribbon.cmd.analyzePerformance', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }, plan('later', 'analyzeTable', ScanSearch) /* a normalisation wizard (splitting a table with repeated values) is out of scope */),
      // C3: Split Database (Access labels it after the back-end's format), C7: To a Server; design only, absent from a runtime base
      group('moveData', { id: 'splitDatabase', icon: Split, labelKey: 'ribbon.cmd.splitDatabase', size: 'lg', enabled: (c) => c.hasBase && !c.readOnly },
        { id: 'moveToServer', icon: CloudUpload, labelKey: 'ribbon.cmd.moveToServer', size: 'sm', enabled: (c) => c.hasBase && !c.readOnly }),
    ],
  },
  {
    id: 'help', labelKey: 'ribbon.tab.help', groups: [
      group('help', webPage('help', CircleHelp, 'lg'), webPage('contactSupport', LifeBuoy), webPage('feedback', MessageSquare),
        webPage('showTraining', GraduationCap), webPage('whatsNew', Sparkles)),
    ],
  },
  {
    // Table Design (Création de tableau): the id stays `design`, its test id `ribbon-tab-design`.
    id: 'design', labelKey: 'ribbon.tab.design', contextual: true, visible: designOf('table'), groups: [
      viewGroup(viewDatasheet),
      group('tools',
        { id: 'primaryKey', icon: KeyRound, labelKey: 'ribbon.cmd.primaryKey', size: 'lg', enabled: designWritable },
        { id: 'builder', icon: Wand, labelKey: 'ribbon.cmd.builder', size: 'lg', enabled: (c) => designWritable(c) || (c.mode === 'design' && !c.readOnly && c.linked === 'meta') },
        { id: 'testValidationRules', icon: ShieldCheck, labelKey: 'ribbon.cmd.testValidationRules', size: 'sm', enabled: (c) => c.mode === 'design' && !c.linked },
        { id: 'insertRows', icon: BetweenHorizontalStart, labelKey: 'ribbon.cmd.insertRows', size: 'sm', enabled: designWritable },
        { id: 'deleteRows', icon: ListX, labelKey: 'ribbon.cmd.deleteRows', size: 'sm', enabled: designWritable },
        modifyLookups),
      group('showHide', { id: 'propertySheet', icon: PanelRight, labelKey: 'ribbon.cmd.propertySheet', size: 'lg', enabled: (c) => c.mode === 'design' },
        { id: 'indexes', icon: ListOrdered, labelKey: 'ribbon.cmd.indexes', size: 'lg', enabled: (c) => c.mode === 'design' }),
      group('tableEvents', dataMacroDesign('createDataMacros', FileCog), dataMacroDesign('renameDeleteMacro', FilePen)),
      relationshipsGroup,
    ],
  },
  {
    id: 'tableFields', labelKey: 'ribbon.tab.tableFields', contextual: true, passive: true, visible: (c) => c.kind === 'table' && sheet(c) && c.datasheetDesign !== false, groups: [
      viewGroup(viewDesign),
      group('addDelete', fieldCmd('addShortText', Type, 'lg'), fieldCmd('addNumber', Hash, 'lg'), fieldCmd('addCurrency', Euro, 'lg'),
        fieldCmd('addDateTime', CalendarClock), fieldCmd('addYesNo', SquareCheck), { ...fieldCmd('moreFields', CirclePlus), popup: true }, fieldCmd('deleteField', Trash2)),
      group('properties', fieldCmd('nameCaption', Tag), fieldCmd('defaultValue', TextCursorInput), fieldCmd('fieldSize', Ruler), fieldCmd('modifyLookups', ListChecks),
        fieldCmd('modifyExpression', SquareFunction)),
      group('formatting', { ...fieldCmd('dataType', Shapes), popup: true }, { ...fieldCmd('format', Brush), popup: true },
        fieldCmd('currencyFormat', Euro, 'xs'), fieldCmd('percentFormat', Percent, 'xs'), fieldCmd('commaFormat', Hash, 'xs'),
        fieldCmd('increaseDecimals', DecimalsArrowRight, 'xs'), fieldCmd('decreaseDecimals', DecimalsArrowLeft, 'xs')),
      // pressed from the selected field (the datasheet's command state)
      group('fieldValidation', { ...fieldCmd('required', Asterisk), active: () => false }, { ...fieldCmd('unique', Fingerprint), active: () => false },
        { ...fieldCmd('indexed', ListOrdered), active: () => false }, { ...fieldCmd('validation', ShieldCheck), popup: true }),
    ],
  },
  {
    // Table Properties (foundation step 2): the Navigation Pane's Properties dialog, read-only on a read-only base.
    id: 'table', labelKey: 'ribbon.tab.table', contextual: true, passive: true, visible: (c) => c.kind === 'table' && sheet(c), groups: [
      group('properties', { id: 'tableProperties', icon: Settings, labelKey: 'ribbon.cmd.tableProperties', size: 'lg', enabled: (c) => c.kind === 'table' && sheet(c) }),
      // T2: a table's data macros; a linked table's datasheet turns them off (command state)
      group('beforeEvents', fieldCmd('beforeChange', PencilLine, 'lg'), fieldCmd('beforeDelete', Trash, 'lg')),
      group('afterEvents', fieldCmd('afterInsert', ListPlus, 'lg'), fieldCmd('afterUpdate', PenLine, 'lg'), fieldCmd('afterDelete', ListMinus, 'lg')),
      group('namedMacros', fieldCmd('namedMacro', Zap, 'lg')),
      relationshipsGroup,
    ],
  },
  {
    // The layout is the viewer's: it moves in read-only too, without being saved. Hide Table and Direct Relationships need a
    // selected table: the window registers them only then.
    id: 'relationshipDesign', labelKey: 'ribbon.tab.relationshipDesign', contextual: true, visible: relationsWindow, groups: [
      group('tools',
        { id: 'editRelationships', icon: PencilLine, labelKey: 'ribbon.cmd.editRelationships', size: 'lg', enabled: (c) => relationsWindow(c) && !c.readOnly },
        { id: 'clearLayout', icon: Eraser, labelKey: 'ribbon.cmd.clearLayout', size: 'lg', enabled: relationsWindow },
        { id: 'relationshipReport', icon: ScrollText, labelKey: 'ribbon.cmd.relationshipReport', size: 'lg', enabled: relationsWindow }),
      group('relationships',
        { id: 'addTables', icon: SquarePlus, labelKey: 'ribbon.cmd.addTables', size: 'lg', enabled: relationsWindow },
        { id: 'hideTable', icon: EyeOff, labelKey: 'ribbon.cmd.hideTable', size: 'sm', enabled: relationsWindow },
        { id: 'directRelationships', icon: GitCommitHorizontal, labelKey: 'ribbon.cmd.directRelationships', size: 'sm', enabled: relationsWindow },
        { id: 'allRelationships', icon: Network, labelKey: 'ribbon.cmd.allRelationships', size: 'sm', enabled: relationsWindow },
        { id: 'closeRelationships', icon: X, labelKey: 'ribbon.cmd.closeRelationships', size: 'lg', enabled: relationsWindow }),
    ],
  },
  {
    id: 'queryDesign', labelKey: 'ribbon.tab.queryDesign', contextual: true, visible: designOf('query'), groups: [
      // A3 Task 8 (the grid); Run: a select query's datasheet, an action query's run (Task 10). Task 9: SQL View
      // (pressed in SQL view; from the datasheet too, by the status bar), Union (switches to SQL view), the criteria rows, Top Values, Parameters, the property sheet and
      // Table Names (the Table row, a view option: also on a read-only base); the grid commands are registered in the grid only.
      group('results', viewDatasheet, viewSql,
        { id: 'runQuery', icon: Play, labelKey: 'ribbon.cmd.runQuery', size: 'lg', enabled: designOf('query') }),
      group('queryType', queryKind('selectQuery', Table2, 'lg'), queryKind('makeTableQuery', Table, 'lg'), queryKind('appendQuery', ListPlus, 'lg'),
        queryKind('updateQuery', PenLine, 'lg'), queryKind('crosstabQuery', Grid2x2, 'lg'), queryKind('deleteQuery', ListX, 'lg'),
        grid('unionQuery', Combine, 'sm'), queryKind('passThroughQuery', ArrowRightLeft, 'sm')),
      group('querySetup', grid('addTables', SquarePlus, 'lg'), grid('insertRows', BetweenHorizontalStart, 'sm'), grid('deleteRows', ListX, 'sm'),
        grid('builder', Wand, 'sm'), grid('insertColumns', BetweenVerticalStart, 'sm'), grid('deleteColumns', Columns3, 'sm'),
        grid('returnValues', ArrowUpNarrowWide, 'sm')),
      group('showHide', grid('queryTotals', Sigma, 'lg'), grid('parameters', Braces, 'lg'), grid('propertySheet', PanelRight, 'sm'),
        { id: 'tableNames', icon: Heading, labelKey: 'ribbon.cmd.tableNames', size: 'sm', enabled: designOf('query'), active: off }),
      // the Query Builder (Record Source, Row Source): Save As a query, Close (which asks to update the property), as in Access
      { ...group('builderClose', { id: 'builderSaveAs', icon: Save, labelKey: 'ribbon.cmd.builderSaveAs', size: 'lg', enabled: (c) => !!c.builder && c.hasBase && !c.readOnly },
        { id: 'builderClose', icon: X, labelKey: 'ribbon.cmd.builderClose', size: 'lg', enabled: (c) => !!c.builder }), visible: (c) => !!c.builder },
    ],
  },
  {
    id: 'formDesign', labelKey: 'ribbon.tab.formDesign', contextual: true, visible: formEditor, groups: [
      viewGroup(viewForm, viewDatasheet, viewLayout, viewDesign),
      themesGroup,
      controls('A4', false, { ...delivered(controls('A4', false).commands, [...FORM_CONTROLS, 'hyperlink', 'navigationControl'], formEditorWritable), insertImage: insertImageCmd, insertModernChart: insertModernChartCmd }),   // Hyperlink: a label with an address (D3)
      group('headerFooter', ...headerFooter('A4', delivered(headerFooter('A4'), ['logo', 'title', 'dateTime'], formEditorWritable))),
      // in a read-only base they open read-only (the view's sheet, Field List and Tab Order dialog refuse the changes)
      // en mode Page : pas d'Ordre de tabulation (L2)
      group('tools', { id: 'addExistingFields', icon: ListPlus, labelKey: 'ribbon.cmd.addExistingFields', size: 'sm', enabled: formEditor },
        { id: 'propertySheet', icon: PanelRight, labelKey: 'ribbon.cmd.propertySheet', size: 'lg', enabled: formEditor },
        { id: 'tabOrder', icon: ArrowDown, labelKey: 'ribbon.cmd.tabOrder', size: 'sm', enabled: designOf('form') },
        chartSettingsCmd, { id: 'subformInNewWindow', icon: ExternalLink, labelKey: 'ribbon.cmd.subformInNewWindow', size: 'sm', enabled: formEditor }, { id: 'viewCode', icon: Code, labelKey: 'ribbon.cmd.viewCode', size: 'sm', enabled: formEditor }, { id: 'convertMacros', icon: FileCode2, labelKey: 'ribbon.cmd.convertMacros', size: 'sm', enabled: (c) => formEditor(c) && !c.readOnly }),
    ],
  },
  {
    // en mode Page : galerie (L3b) et éléments d'en-tête (L3c), mais ni regroupement ni Liste des champs
    id: 'reportDesign', labelKey: 'ribbon.tab.reportDesign', contextual: true, visible: reportEditor, groups: [
      viewGroup(viewState, viewPrintPreview, viewLayout, viewDesign),
      themesGroup,
      // A5 Task 13: Group & Sort shows or hides the pane (read-only: shown disabled); Totals needs one bound text box of the Detail selected (Design or Layout view);
      // Group & Sort and Hide Details pressed: the pane shown, the Detail hidden (registerCommandStates)
      group('groupingTotals', { id: 'groupSort', icon: ListTree, labelKey: 'ribbon.cmd.groupSort', size: 'lg', enabled: designOf('report'), active: off },
        { id: 'reportTotals', icon: Sigma, labelKey: 'ribbon.cmd.reportTotals', size: 'sm', popup: true, enabled: reportHeaderWritable },
        { id: 'hideDetails', icon: EyeOff, labelKey: 'ribbon.cmd.hideDetails', size: 'sm', enabled: reportDesignWritable, active: off }),
      controls('A5', true, REPORT_CONTROLS),
      group('headerFooter', { id: 'pageNumbers', icon: Hash, labelKey: 'ribbon.cmd.pageNumbers', size: 'lg', enabled: reportHeaderWritable }, ...headerFooter('A5', {
        logo: { id: 'logo', icon: Image, labelKey: 'ribbon.cmd.logo', size: 'sm', enabled: reportHeaderWritable },
        title: { id: 'title', icon: Heading1, labelKey: 'ribbon.cmd.title', size: 'sm', enabled: reportHeaderWritable },
        dateTime: { id: 'dateTime', icon: CalendarClock, labelKey: 'ribbon.cmd.dateTime', size: 'sm', enabled: reportHeaderWritable },
      })),
      // in a read-only base they open read-only (the designer refuses the changes)
      group('tools', { id: 'addExistingFields', icon: ListPlus, labelKey: 'ribbon.cmd.addExistingFields', size: 'sm', enabled: designOf('report') },
        { id: 'propertySheet', icon: PanelRight, labelKey: 'ribbon.cmd.propertySheet', size: 'lg', enabled: reportEditor }, chartSettingsCmd,
        { id: 'subreportInNewWindow', icon: ExternalLink, labelKey: 'ribbon.cmd.subreportInNewWindow', size: 'sm', enabled: reportEditor }, { id: 'viewCode', icon: Code, labelKey: 'ribbon.cmd.viewCode', size: 'sm', enabled: reportEditor }, { id: 'convertMacros', icon: FileCode2, labelKey: 'ribbon.cmd.convertMacros', size: 'sm', enabled: (c) => reportEditor(c) && !c.readOnly }),
    ],
  },
  {
    // Arrange and Format: the generic designer of A4 (Task 3), reused by A5's reports.
    id: 'arrange', labelKey: 'ribbon.tab.arrange', contextual: true, visible: formOrReportDesign, groups: [
      group('layoutTable', layoutPopupCmd('layoutGridlines', Grid3x3), layoutCmd('stacked', Rows3, 'lg'), layoutCmd('tabular', Columns3, 'lg'),
        { ...layoutCmd('removeLayout', Ungroup, 'lg'), visible: inDesign }),   // Layout view (Access S4g): no Remove Layout
      group('rowsColumns', layoutCmd('insertAbove', ArrowUpToLine, 'lg'), layoutCmd('insertBelow', ArrowDownToLine, 'lg'),
        layoutCmd('insertLeft', ArrowLeftToLine, 'lg'), layoutCmd('insertRight', ArrowRightToLine, 'lg'),
        layoutCmd('selectLayout', SquareDashedMousePointer, 'sm'), layoutCmd('selectColumn', Columns2, 'sm'), layoutCmd('selectRow', Rows2, 'sm')),
      group('mergeSplit', layoutCmd('merge', Merge, 'sm'), layoutCmd('splitVertically', SquareSplitVertical, 'sm'), layoutCmd('splitHorizontally', SquareSplitHorizontal, 'sm')),
      group('move', layoutCmd('moveUp', ArrowUp, 'lg'), layoutCmd('moveDown', ArrowDown, 'lg')),
      group('position', layoutPopupCmd('controlMargins', Scan), layoutPopupCmd('controlPadding', Expand), layoutPopupCmd('anchoring', Anchor)),
      { ...group('sizingOrdering', arrangeCmd('sizeSpace', Scaling, true), arrangeCmd('align', AlignStartVertical, true), arrangeCmd('bringToFront', BringToFront),
        arrangeCmd('sendToBack', SendToBack)), visible: inDesign },   // absent in Layout view
    ],
  },
  {
    id: 'format', labelKey: 'ribbon.tab.format', contextual: true, visible: formOrReportDesign, groups: [
      // selecting works read-only. Two rows per group, as Access's: boxes (Ribbon.tsx RibbonBox) above, buttons below
      rowsOf(group('selection', { ...formatCmd('objectList', ListTree, 'sm', true, formOrReportDesign), box: 'select' }, formatCmd('selectAll', SquareDashed, 'sm', undefined, formOrReportDesign)),
        [['objectList'], ['selectAll']]),
      rowsOf(group('font', { ...formatCmd('font', Type, 'sm', 'dialog'), box: 'combo' }, { ...formatCmd('fontSize', ALargeSmall, 'sm', true), box: 'combo' }, resized(formatPainter, 'xs'),
        pressable('bold', Bold), pressable('italic', Italic), pressable('underline', Underline), formatCmd('fontColor', Baseline, 'xs', 'dialog'),
        formatCmd('backColor', PaintBucket, 'xs', 'dialog'), pressable('alignLeft', AlignLeft), pressable('alignCenter', AlignCenter), pressable('alignRight', AlignRight)),
        [['font', 'fontSize', 'formatPainter'], ['bold', 'italic', 'underline', '|', 'fontColor', 'backColor', '|', 'alignLeft', 'alignCenter', 'alignRight']]),
      // the existing Access order: Increase Decimals, then Decrease
      rowsOf(group('number', { ...formatCmd('format', Brush, 'sm', true), box: 'select' }, formatCmd('currencyFormat', Euro, 'xs'), formatCmd('percentFormat', Percent, 'xs'),
        formatCmd('commaFormat', Hash, 'xs'), formatCmd('increaseDecimals', DecimalsArrowRight, 'xs'), formatCmd('decreaseDecimals', DecimalsArrowLeft, 'xs')),
        [['format'], ['currencyFormat', 'percentFormat', 'commaFormat', '|', 'increaseDecimals', 'decreaseDecimals']]),
      group('background', { id: 'backgroundImage', icon: Wallpaper, labelKey: 'ribbon.cmd.backgroundImage', size: 'lg', popup: true, enabled: formOrReportDesign }, resized(alternateRowColor, 'lg')),
      group('controlFormatting', formatCmd('conditionalFormatting', ConditionalFormat, 'lg'), formatCmd('shapeFill', PaintBucket, 'sm', 'dialog'), formatCmd('shapeOutline', Square, 'sm', 'dialog')),
    ],
  },
  {
    id: 'pageSetup', labelKey: 'ribbon.tab.pageSetup', contextual: true, visible: reportEditor, groups: [
      group('pageSize', pageSize, margins, showMargins, printDataOnly),
      pageLayoutGroup,
    ],
  },
  {
    id: 'printPreview', labelKey: 'ribbon.tab.printPreview', contextual: true, visible: (c) => c.kind === 'report' && c.mode === 'run', groups: [
      // Affichage (Etat ↔ Page): the report's Page view is reachable from its preview, as the form's from its Form view
      viewGroup(viewState, viewPrintPreview, viewLayout, viewDesign),
      group('print', { id: 'print', icon: Printer, labelKey: 'ribbon.cmd.print', size: 'lg', enabled: doc }),
      group('pageSize', pageSize, margins, printPreviewDataOnly),
      pageLayoutGroup,
      group('zoom', previewCmd('previewZoom', ZoomIn), previewCmd('onePage', File), previewCmd('twoPages', Files),
        { id: 'morePages', icon: LayoutGrid, labelKey: 'ribbon.cmd.morePages', size: 'lg', popup: true, enabled: doc }),
      group('data', refresh, exportExcel, exportText, exportPdf, exportMore),
      group('closePreview', previewCmd('closePreview', X)),
    ],
  },
  {
    id: 'macroDesign', labelKey: 'ribbon.tab.macroDesign', contextual: true, visible: designOf('macro'), groups: [
      // none changes the file: enabled on a read-only base too. Pressed (the view's command states): Single Step on, the
      // catalogue shown, unsafe actions listed; Expand / Collapse Actions need a selected block (command state).
      // Run and Single Step: not for an embedded macro, an event needs its object (R16)
      group('tools', { ...macroCmd('macroRun', Play, 'lg'), enabled: namedMacro }, { ...macroCmd('singleStep', StepForward), enabled: namedMacro, active: off },
        { ...macroCmd('convertMacros', FileCode2), enabled: (c) => namedMacro(c) && !c.readOnly }),
      group('expandCollapse', macroCmd('expandActions', UnfoldVertical), macroCmd('collapseActions', FoldVertical), macroCmd('expandAll', ChevronsDown),
        macroCmd('collapseAll', ChevronsUp)),
      group('showHide', { ...macroCmd('actionCatalog', BookOpen, 'lg'), active: off }, { ...macroCmd('showAllActions', ListChecks), active: off }),
    ],
  },
  // The module editor's tab, shown beside Home without taking over (passive). Convert VBA to Python: the editor's command state says whether the open text is untouched imported VBA.
  {
    id: 'moduleDesign', labelKey: 'ribbon.tab.moduleDesign', contextual: true, passive: true, visible: designOf('module'), groups: [
      // Run (F5) runs the procedure under the caret; Stop ends it (enabled while one runs: the editor's command state); Compile checks every module's syntax
      group('tools',
        { id: 'moduleRun', icon: Play, labelKey: 'ribbon.cmd.moduleRun', size: 'lg', enabled: designOf('module') },
        { id: 'moduleStop', icon: Square, labelKey: 'ribbon.cmd.moduleStop', size: 'sm', enabled: designOf('module') },
        { id: 'moduleCompile', icon: CheckCheck, labelKey: 'ribbon.cmd.moduleCompile', size: 'sm', enabled: designOf('module') },
        { id: 'moduleFind', icon: Search, labelKey: 'ribbon.cmd.moduleFind', size: 'sm', enabled: designOf('module') },
        { id: 'convertVba', icon: FileCode2, labelKey: 'ribbon.cmd.convertVba', size: 'lg', enabled: (c) => designOf('module')(c) && !c.readOnly }),
    ],
  },
];

/** The ribbon command whose menu is open (A4 designer's RibbonPopup): its button shows aria-expanded. */
let openPopup: CommandId | null = null;
export function setOpenPopup(id: CommandId | null): void { if (openPopup !== id) { openPopup = id; changed(); } }
export const openPopupOf = (): CommandId | null => openPopup;

/** Shortcut keys shown in ScreenTips (those App's key handler and the document views really answer). */
export const SHORTCUT_KEYS: Partial<Record<CommandId, string>> = { save: 'Ctrl+S', find: 'Ctrl+F', refresh: 'Shift+F9', propertySheet: 'F4', moduleRun: 'F5' };

/** What the Quick Access Toolbar may hold: Save, Undo, Redo, and every delivered ribbon command (a menu opens under the button
 *  that was clicked, see commandAnchor). The first entry of an id wins. */
let choicesCache: Map<string, { icon: LucideIcon; labelKey: string }> | undefined;
export function quickAccessChoices(): Map<string, { icon: LucideIcon; labelKey: string }> {
  if (choicesCache) return choicesCache;
  const m = new Map<string, { icon: LucideIcon; labelKey: string }>([['save', { icon: Save, labelKey: 'ribbon.cmd.save' }], ['undo', { icon: Undo2, labelKey: 'ribbon.cmd.undo' }], ['redo', { icon: Redo2, labelKey: 'ribbon.cmd.redo' }]]);
  for (const t of RIBBON) for (const g of t.groups) for (const c of g.commands) if (!c.planned && !m.has(c.id)) m.set(c.id, { icon: c.icon, labelKey: c.labelKey });
  return (choicesCache = m);
}

/** Where each delivered command sits in the built-in ribbon (first place), as labels: Customize Ribbon shows it to tell same-named commands apart. */
export function commandPlaces(tr: (key: string) => string): Map<string, { group: string; tab: string }> {
  const m = new Map<string, { group: string; tab: string }>();
  for (const t of RIBBON) for (const g of t.groups) for (const c of g.commands) if (!c.planned && !m.has(c.id)) m.set(c.id, { group: g.label ?? tr(g.labelKey), tab: t.label ?? tr(t.labelKey) });
  return m;
}

// ---------- Customize Ribbon ----------
let custom: RibbonCustom = NO_RIBBON_CUSTOM;
/** The workstation's customization (publishSettings calls it): the ribbon shows its tabs from the next render. */
export function setRibbonCustom(c: RibbonCustom): void { if (c !== custom) { custom = c; changed(); } }

/** The delivered command with this id that a custom group may hold (the one quickAccessChoices lists), as a small button. */
function customCommand(id: string): RibbonCommand | undefined {
  for (const t of RIBBON) for (const g of t.groups) for (const c of g.commands) if (c.id === id && !c.planned) return { ...c, size: 'sm', box: undefined };
  return undefined;
}
/** The main tabs of Customize Ribbon: the built-in ones that can be hidden, renamed, moved, and the custom tabs. Contextual tabs stay as delivered. */
export const isMainTab = (t: RibbonTab): boolean => !t.contextual;

/** RIBBON with the customization applied; RIBBON itself when there is none. Home is never hidden (the view switch and Close live there);
 *  a command this version does not know is left out of its custom group, an empty custom group is not shown. */
export function customizedTabs(c: RibbonCustom = custom): RibbonTab[] {
  if (c === NO_RIBBON_CUSTOM) return RIBBON;
  const own = (gs: RibbonCustom['tabs'][number]['groups']): RibbonGroup[] => gs.flatMap((g) => {
    const commands = g.commands.flatMap((id) => customCommand(id) ?? []);
    return commands.length ? [{ id: g.id, labelKey: '', label: g.label, commands }] : [];
  });
  // built-in tabs: renamed tab and groups, then the custom groups added to them
  const builtIn = RIBBON.map((t): RibbonTab => ({ ...t, label: c.names[t.id] ?? t.label,
    groups: [...t.groups.map((g) => { const n = c.groupNames?.[`${t.id}.${g.id}`]; return n ? { ...g, label: n } : g; }), ...own(c.groups?.[t.id] ?? [])] }));
  const fromCustom = c.tabs.map((t): RibbonTab => ({ id: t.id as RibbonTabId, labelKey: '', label: t.label, groups: own(t.groups) }));
  const main = [...builtIn.filter(isMainTab), ...fromCustom].filter((t) => t.id === 'home' || !c.hidden.includes(t.id));
  const rank = (t: RibbonTab) => { const i = c.order.indexOf(t.id); return i < 0 ? c.order.length + main.indexOf(t) : i; };
  return [...main.sort((a, b) => rank(a) - rank(b)), ...builtIn.filter((t) => !isMainTab(t))];
}
/** The built-in groups of a tab (Customize Ribbon lists them, to rename them). */
export const builtInGroups = (tabId: string): RibbonGroup[] => RIBBON.find((t) => t.id === tabId)?.groups ?? [];
/** The contextual tabs, listed under Tool Tabs in Customize Ribbon. */
export const toolTabsForOptions = (c: RibbonCustom): { id: string; labelKey: string; label?: string }[] =>
  RIBBON.filter((t) => !isMainTab(t)).map((t) => ({ id: t.id, labelKey: t.labelKey, label: c.names[t.id] }));

/** The ribbon button a command was last started from (ribbon or Quick Access Toolbar): its menu opens under that one. */
let clicked: HTMLElement | null = null;
export const setClickedButton = (el: HTMLElement | null): void => { clicked = el; };
/** The button a command's menu anchors to: the one just clicked if it is the command's, else the first button of the command. */
export const commandAnchor = (id: string): HTMLElement | null =>
  (clicked?.isConnected && clicked.dataset.cmd === id ? clicked : document.querySelector<HTMLElement>(`[data-cmd="${CSS.escape(id)}"]`));
/** The ids Customize Ribbon lists, in the order shown: the built-in main tabs and the custom ones (hidden ones too). */
export function mainTabsForOptions(c: RibbonCustom): { id: string; labelKey: string; label?: string; custom: boolean }[] {
  const all = [...RIBBON.filter(isMainTab).map((t) => ({ id: t.id as string, labelKey: t.labelKey, label: c.names[t.id], custom: false })),
    ...c.tabs.map((t) => ({ id: t.id, labelKey: '', label: t.label, custom: true }))];
  const rank = (t: { id: string }) => { const i = c.order.indexOf(t.id); return i < 0 ? c.order.length + all.indexOf(t as never) : i; };
  return all.sort((a, b) => rank(a) - rank(b));
}
