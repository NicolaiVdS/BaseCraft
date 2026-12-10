// Converter of the text Access's SaveAsText writes for a form or a report into a BaseCraft design document, batch E4. Pure module.
import { convertAccessMacro, parseAccessMacro } from './access-macro';
import { AccessTextError, blockBytes, parseAccessText, type AccessBlock } from './access-text';
import { accessPage } from './access-page';
import { readConditions, readConditions14, type AccessCondition } from './access-conditions';
import { resolveAccess } from './access-design-defaults';
import { accessThemed, type AccessTheme } from './access-theme';
import { captionParts } from './design/access-keys';
import { EVENTS, readEvent } from './design/events';
import { writeConditions, type CondOp, type FormatCondition } from './design/format-conditions';
import { CELL_PROPS, readLayouts, reflow, sectionRef, withLayouts, type CellProps, type Layout, type LayoutCell, type SectionRef } from './design/layout';
import { EVENT_PROCEDURE, procedureName } from './python/code-behind';
import { parsePythonCall } from './python/call-text';
import { PROPERTY_CATALOG, defaultFor, descriptorFor, type PropertyDescriptor, type PropertyEditorKind, type PropertyTarget } from './design/properties';
import type { ControlDef, ControlKind, DesignDoc, SectionDef, SectionKind } from './design/model';
import { parseCanonical, serialize, serializeCriteria } from './expr/parser';
import { MAX_TWIPS, foldName, isValidObjectName } from './field-types';
import { pivotFieldNames, readPivotChart, type LostItem } from './access-pivot-chart';
import { readModernChart } from './access-modern-chart';
import { DEFAULT_COLUMNS, type GroupLevel } from './report/model';
import { dibToPng } from './dib-png';
import { parseMask } from './expr/input-mask';
import { PICTURE_MAX_BYTES, pictureDataUrl, sniffPicture } from './pictures';

export interface DesignNote {
  code: 'controlReplaced' /* part: control, reason: Access block type */ | 'eventDropped' /* part, reason: 'procedure' | 'expression' | 'embeddedMacro' */
    | 'expressionKept' /* part: control, or 'grouping' */ | 'sectionDropped' /* part: Access block type */ | 'controlRenamed' /* part: old name, reason: new name */
    | 'eventProcedure' /* part: the procedure, kept as [Event Procedure] (keepProcedures) */ | 'pageDefault' | 'pivotChartNotRead' | 'pivotTable' /* the PivotTable view is not carried */ | 'pivotHidden' /* n: controls hidden behind the chart */ | 'modernChart' /* part: what the chart plots, lost: what it showed that the control does not, fields: what it reads */ | 'pivotChart' /* part: what the chart plots, lost: what it showed that the control does not, fields: what it reads */ | 'macroNote' /* part: `Owner.Event` and `: <Access action>` when the note has one, reason: the MacroNote code */;
  part?: string; reason?: string; n?: number; lost?: LostItem[]; fields?: string[] }
export interface ConvertedDesign {
  doc: DesignDoc;                 // recordSource is always null here: the engine resolves it
  recordSource: string;           // as Access wrote it ('' when none)
  ignored: Map<string, number>;   // SaveAsText property name → times it was present and not carried
  notes: DesignNote[];
  code: string | null;            // the code-behind (the VBA after CodeBehindForm / CodeBehindReport), null when there is none
  layouts: { carried: number; left: string[]; shift: number };   // control layouts: carried, the reason of each one left out, the largest move of a member (twips) when reflowed
}

type Raw = number | string;
interface Ctx { kind: 'form' | 'report'; defaults: ReadonlyMap<string, AccessBlock>; theme?: AccessTheme; ignored: Map<string, number>; notes: DesignNote[]; keep: boolean; keepCall?: (fn: string) => boolean; names: Set<string>; nextSuffix: Map<string, number>; made: number; sec: number; cells: LCell[]; badIds: Set<number> }   // made: controls so far; names: folded; nextSuffix: folded base → the next number to try
/** What a converter can reach: the resolved value of another name of the same block, a count of its own name, the "kept as written" note. */
interface X { get(name: string): Raw | undefined; count(name: string): void; kept(): void }
type Conv = (v: Raw, x: X, d: PropertyDescriptor) => unknown;   // undefined: not carried; null: read, nothing to write

const num = (v: Raw): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const twips = (n: number) => Math.round(clamp(n, 0, MAX_TWIPS));
const table = (t: readonly string[]): Conv => (v) => (typeof v === 'number' ? t[v] || undefined : undefined);   // '' : a number Access does not use
const hex = (n: number) => `#${[n & 255, (n >> 8) & 255, (n >> 16) & 255].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

// System colours (index = n & 0xff of a negative colour) as Windows paints them.
const SYSTEM_COLORS = new Map([[5, '#ffffff'], [8, '#000000'], [15, '#f0f0f0'], [18, '#000000'], [13, '#0078d7'], [14, '#ffffff'], [16, '#a0a0a0'], [17, '#6d6d6d'],
  [12, '#ababab'], [4, '#f0f0f0'], [24, '#ffffe1'], [23, '#000000'], [6, '#646464'], [20, '#ffffff'], [21, '#696969'], [22, '#e3e3e3']]);
const rgb = (v: number): `#${string}` | undefined => (v >= 0 ? (v <= 0xffffff ? hex(v) as `#${string}` : undefined) : SYSTEM_COLORS.get(v & 0xff) as `#${string}` | undefined);
const color: Conv = (v) => {
  if (typeof v !== 'number' || !Number.isInteger(v)) return undefined;
  return rgb(v);
};
// Line styles of Access (BorderLineStyle; the gridlines count the same from 0 transparent, 1 solid): dots are 3-4 (4-5 for gridlines).
const lineOf = (ls: Raw | undefined) => (typeof ls !== 'number' ? undefined : ls === 0 || ls === 7 ? 'solid' : ls === 3 || ls === 4 ? 'dotted' : 'dashed');
const border: Conv = (v, x) => (v === 0 ? 'transparent' : typeof v === 'number' ? lineOf(x.get('BorderLineStyle')) : undefined);
const gridline: Conv = (v) => (v === 0 ? 'transparent' : v === 1 ? 'solid' : v === 4 || v === 5 ? 'dotted' : typeof v === 'number' ? 'dashed' : undefined);

/** `=expr` of a ControlSource: canonical when BaseCraft reads it, as written (and noted) when not. */
const controlSource: Conv = (v, x) => {
  if (typeof v !== 'string' || !v.startsWith('=')) return typeof v === 'string' ? v : undefined;
  try { return `=${serialize(parseCanonical(v.slice(1)))}`; } catch { x.kept(); return v; }
};
// DefaultValue and ValidationRule are stored as the Property Sheet's ExpressionField stores them (toCanonical).
const expression = (criteria: boolean): Conv => (v, x) => {
  if (typeof v !== 'string') return undefined;
  if (v === '') return '';
  try {
    const text = criteria ? v : v.replace(/^=/, '');
    return criteria ? serializeCriteria(parseCanonical(text, { criteria: true })) : serialize(parseCanonical(text));
  } catch { x.kept(); return v; }
};
const rowSourceType = (v: Raw) => (v === 'Table/Query' ? 'tableQuery' : v === 'Value List' ? 'valueList' : undefined);

const BY_EDITOR: Partial<Record<PropertyEditorKind, Conv>> = {
  text: (v) => (typeof v === 'string' ? v : undefined), font: (v) => (typeof v === 'string' ? v : undefined),
  rowSource: (v, x) => (typeof v === 'string' && (x.get('RowSourceType') === undefined || rowSourceType(x.get('RowSourceType')!)) ? v : undefined),
  objectName: (v) => (typeof v === 'string' ? v : undefined), fieldList: (v) => (typeof v === 'string' ? v : undefined),
  bool: (v) => (typeof v === 'number' ? v !== 0 : undefined),
  twips: (v) => { const n = num(v); return n === undefined ? undefined : twips(n); },
  number: (v, _x, d) => { const n = num(v); return n === undefined ? undefined : (d.integer ? Math.round : (a: number) => a)(clamp(n, d.min ?? -Infinity, d.max ?? Infinity)); },
  color, controlSource, expression: expression(false), criteria: expression(true),
};
// Enums, by catalogue name.
const SPECIAL: Record<string, Conv> = {
  BackStyle: table(['transparent', 'normal']),
  SpecialEffect: table(['flat', 'raised', 'sunken', 'etched', 'shadowed', 'chiseled']),   // Access's 0..5
  FontWeight: (v) => (typeof v === 'number' ? (v >= 600 ? 'bold' : 'normal') : undefined),
  TextAlign: (v) => (typeof v === 'number' ? ['general', 'left', 'center', 'right'][v] ?? 'general' : undefined),
  DefaultView: (v, x) => { const r = typeof v === 'number' ? ['single', 'continuous', 'datasheet'][v] : undefined; if (!r) x.count('DefaultView'); return r ?? 'single'; },
  SizeMode: table(['clip', 'stretch', '', 'zoom']),
  MinMaxButtons: table(['none', 'min', 'max', 'both']), BorderStyle: table(['none', 'thin', 'sizable', 'dialog']),   // BorderStyle: the form's window (controls' line style is OldBorderStyle)
  PictureAlignment: table(['topLeft', 'topRight', 'center', 'bottomLeft', 'bottomRight', 'formCenter']),
  ForceNewPage: table(['none', 'before', 'after', 'beforeAndAfter']),
  NewRowOrCol: table(['none', 'before', 'after', 'beforeAndAfter']),
  RunningSum: table(['no', 'overGroup', 'overAll']),
  PageHeader: table(['allPages', 'notWithReportHeader', 'notWithReportFooter', 'notWithBoth']), PageFooter: table(['allPages', 'notWithReportHeader', 'notWithReportFooter', 'notWithBoth']),
  GrpKeepTogether: table(['perColumn', 'perPage']),
  HorizontalAnchor: table(['left', 'right', 'both']), VerticalAnchor: table(['top', 'bottom', 'both']),
  ShowDatePicker: table(['never', 'forDates']),
  DecimalPlaces: (v) => (v === 255 ? 'auto' : typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 15 ? String(v) : undefined),
  RowSourceType: rowSourceType,
  Shape: (v) => (v === 0 ? 'rectangle' : v === 1 ? null : undefined),   // 1: a rounded rectangle, what a button is here; the other shapes have no equivalent
  TextFormat: (v) => (v === 1 ? 'rich' : null),   // 0, plain: the field decides here
  InputMask: (v) => { try { parseMask(String(v)); return String(v); } catch { return undefined; } },   // a mask this engine does not read is counted
  OrderBy: (v, x) => (typeof v === 'string' && x.get('OrderByOn') === 1 ? v : undefined),   // a sort Access has on (Order By On Load, off: not applied at opening, kept as its own property)
  ScrollBars: table(['neither', 'horizontal', 'vertical', 'both']),   // the form's (a text box's: moot)
  AlternateBackColor: (v, x, d) => (v === -2 || v === x.get('BackColor') ? null : color(v, x, d)),   // -2: No Color; the Back Color again alternates nothing either
  ColumnWidth: (v) => { const n = num(v); return n === undefined ? undefined : n < 0 ? null : n === 0 ? undefined : twips(n); },   // -1 / -2: Access's automatic width, BaseCraft's absence
  EnterKeyBehavior: table(['default', 'newLine']),
  PictureSizeMode: table(['clip', 'stretch', '', 'zoom', 'stretchH', 'stretchV']),   // the form's or report's picture (Stretch Horizontal / Vertical: 4 / 5, accepted by Access's object model)
  Cycle: table(['allRecords', 'currentRecord', 'currentPage']),   // Tab past the last control: the next record, the same record, the same page
  RecordsetType: table(['dynaset', 'dynasetInconsistent', 'snapshot']), Style: table(['tabs', 'buttons', 'none']), MultiSelect: table(['none', 'simple', 'extended']),   // a tab control's Style: the only Style a control has
  ListWidth: (v) => (v === 'Auto' ? null : BY_EDITOR.twips!(v, undefined as never, undefined as never)),   // Auto: the control's width, the absence here
  SeparatorCharacters: (v) => (v === 'Auto' || v === '' ? null : typeof v === 'string' ? v : undefined),
  ColumnOrder: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v + 1 : undefined),   // the text counts from 0, the object model (and the catalogue) from 1
};
const SIDES = ['Top', 'Bottom', 'Left', 'Right'];
for (const s of SIDES) SPECIAL[`GridlineStyle${s}`] = gridline;

const DESC = new Map(PROPERTY_CATALOG.map((d) => [d.name, d]));
/** Every SaveAsText property that is carried, by its SaveAsText name: the catalogue name it becomes and how. `also`: names read with it (consumed). */
const MAP = new Map<string, { to: string; conv: Conv; also?: string[] }>();
for (const n of ['Caption', 'InheritValueList', 'DefaultView', 'NavigationButtons', 'Width', 'Visible', 'Format', 'DecimalPlaces', 'ShowDatePicker', 'ColumnCount', 'ColumnWidths', 'ColumnHeads',
  'BackStyle', 'SpecialEffect', 'BackColor', 'BorderWidth', 'BorderColor', 'GridlineColor', 'HorizontalAnchor', 'VerticalAnchor', 'ForeColor', 'FontName', 'FontSize',
  'FontWeight', 'FontItalic', 'FontUnderline', 'TextAlign', 'CanGrow', 'CanShrink', 'KeepTogether', 'RepeatSection', 'ForceNewPage', 'AllowAdditions', 'DataEntry', 'Cycle',
  'AllowEdits', 'AllowDeletions', 'AllowFilters', 'AllowFormView', 'AllowDatasheetView', 'AllowLayoutView', 'OrderBy', 'InputMask', 'TextFormat', 'RunningSum', 'HideDuplicates', 'PageHeader', 'PageFooter', 'NewRowOrCol', 'GrpKeepTogether', 'Filter', 'FilterOnLoad', 'OrderByOnLoad', 'Shape', 'AutoResize', 'AutoCenter', 'BorderStyle', 'ControlBox', 'MinMaxButtons', 'CloseButton', 'PopUp', 'Modal', 'ControlSource', 'RowSourceType', 'RowSource', 'BoundColumn', 'LimitToList', 'DefaultValue', 'ValidationRule',
  'ValidationText', 'Enabled', 'Locked', 'OptionValue', 'HyperlinkAddress', 'SourceObject', 'LinkMasterFields', 'LinkChildFields', 'RecordSelectors',
  'SizeMode', 'PictureAlignment', 'PictureSizeMode', 'LineSlant', 'Tag', 'TabStop', 'TabIndex', 'ControlTipText', 'StatusBarText', 'ColumnWidth', 'ColumnOrder', 'ScrollBars', 'AlternateBackColor', 'EnterKeyBehavior', 'Default', 'Cancel', 'RecordsetType', 'KeyPreview', 'TimerInterval', 'ListRows', 'ListWidth', 'AutoExpand', 'AutoTab', 'Style', 'MultiRow', 'TabFixedWidth', 'TabFixedHeight', 'MultiSelect',
  'HyperlinkSubAddress', 'Moveable', 'FitToScreen', 'NavigationCaption', 'DividingLines', 'SeparatorCharacters', 'TripleState',
  ...SIDES.flatMap((s) => [`GridlineStyle${s}`, `GridlineWidth${s}`, `${s}Margin`, `${s}Padding`])]) {
  MAP.set(n, { to: n, conv: SPECIAL[n] ?? BY_EDITOR[DESC.get(n)!.editor]! });
}
MAP.get('OrderBy')!.also = ['OrderByOn'];
MAP.set('OldBorderStyle', { to: 'BorderStyle', conv: border, also: ['BorderLineStyle'] });   // the object model's BorderStyle; form and report have no such property here

const FORM_SECTIONS = new Map<string, SectionKind | 'dropped'>(Object.entries({ FormHeader: 'formHeader', Section: 'detail', FormFooter: 'formFooter',
  PageHeader: 'dropped', PageFooter: 'dropped', BreakHeader: 'dropped', BreakFooter: 'dropped' } as const));
const REPORT_SECTIONS = new Map<string, SectionKind>(Object.entries({ FormHeader: 'reportHeader', PageHeader: 'pageHeader', BreakHeader: 'groupHeader', Section: 'detail',
  BreakFooter: 'groupFooter', PageFooter: 'pageFooter', FormFooter: 'reportFooter' } as const));
const KINDS = new Map<string, ControlKind>(['Label', 'TextBox', 'CheckBox', 'OptionGroup', 'OptionButton', 'ComboBox', 'ListBox', 'CommandButton', 'ToggleButton',
  'Subform', 'Image', 'Line', 'Rectangle', 'PageBreak', 'Tab', 'Attachment'].map((t) => [t, (t === 'Tab' ? 'tabControl' : t[0]!.toLowerCase() + t.slice(1)) as ControlKind]));
KINDS.set('ModernChart', 'chart');   // Access 365's modern chart: its data and format are flat properties (access-modern-chart.ts)
KINDS.set('BoundObjectFrame', 'attachment');   // an OLE field is an Attachment field here (the import checks that the field is one)
const POSITION = ['Left', 'Top', 'Width', 'Height'];
const CARRIED_ELSEWHERE = new Set(['RecordSource', 'Name']);   // RecordSource: ConvertedDesign.recordSource; Name: the control's name

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
// Pure bookkeeping, no visible effect: theme indexes, VBA's procedure prefix, web/SharePoint publishing, the design grid, quick-style presets (their colours are carried), the numeric twin of RowSourceType.
// Also without effect once imported: what only the design views use (AllowDesignChanges, obsolete; ShowPageMargins, FitToScreen and a section's AutoHeight, Layout view), the twins
// (UnicodeAccessKey of AccessKey, DatasheetGridlinesColor12 of DatasheetGridlinesColor) and the caches (ObjectPalette of a picture, BaseInfo of a RowSource, ColLCID;
// ColumnInfo, a combo box's note of each column's caption and format: Access writes it again itself when it loads the form from text, and the combo box's text
// follows the field's own format whatever the note says, as here (measured on a form printed to PDF; the dropped list itself was not seen)).
// Without meaning here: ColumnGroup / RowGroup (keys of creation of an Access 2007 layout, which the import rebuilds from the positions), IMEMode (Asian input method), AllowPivotChartView /
// AllowPivotTableView (PivotTable views were removed from Access), TabularCharSet, the design grid GridX (as GridY), the *12 twins of the datasheet colours (said again by the others).
const silent = (n: string) => /^(Name|GUID|NameMap|RecSrcDt|ItemSuffix|Right|Bottom|OverlapFlags|Overlaps|LayoutCached(Left|Top|Width|Height)|EventProcPrefix|ThemeFontIndex|RowSourceTypeInt|DisplayOnSharePointSite|NoSaveCTIWhenDisabled|GridY|TabularFamily|QuickStyle|QuickStyleMask|IMESentenceMode|WebImagePadding(Top|Bottom|Left|Right)|AllowDesignChanges|ShowPageMargins|FitToScreen|AutoHeight|UnicodeAccessKey|DatasheetGridlinesColor12|ObjectPalette|BaseInfo|ColumnInfo|ColLCID|CurrencySymbol|TextFontFamily|TextFontCharSet|ColumnGroup|RowGroup|IMEMode|AllowPivotChartView|AllowPivotTableView|TabularCharSet|DatasheetBackColor12|DatasheetForeColor12|GridX)$/.test(n)
  || /(ThemeColorIndex|Tint|Shade)$/.test(n) || n.startsWith('Prt');
/** A value that changes nothing here: a setting that is off for a thing BaseCraft does not have, the datasheet look of an object that never shows as a datasheet,
 *  the saved position of the design window, a tab order on what takes no focus, a datasheet column width or place and the keys of a report. */
const OFF_IS_NOTHING = new Set(['FilterOnLoad', 'OrderByOn', 'DividingLines']);
// A command button Access draws in the classic way (Use Theme off, or a form from before Access 2010): the grey face of Windows, whatever
// these say (measured: a form printed to PDF; face #f0f0f0, no Back Color, no Border Color).
const THEMED_BUTTON = new Set(['BackColor', 'OldBorderStyle', 'BorderLineStyle', 'BorderWidth', 'BorderColor', 'HoverColor', 'PressedColor', 'HoverForeColor', 'PressedForeColor']);
const CLASSIC_FACE = '#f0f0f0';
const BUTTON_COLOURS = ['HoverColor', 'PressedColor', 'HoverForeColor', 'PressedForeColor'];
const REPORT_NOTHING = new Set(['AllowFormView', 'AllowDatasheetView', 'ColumnWidth', 'ColumnOrder', 'EnterKeyBehavior', 'Default', 'Cancel']);   // a report is only printed here: no datasheet, no key
// The datasheet look Access writes in every form as it is by default (measured: Aptos 11, grey lines 15263976, alternate rows 15921906; Calibri before Office 365): nothing was chosen, nothing is lost.
const DATASHEET_USUAL: Record<string, (v: Raw | undefined) => boolean> = {
  DatasheetFontName: (v) => typeof v === 'string' && ['aptos', 'calibri'].includes(v.toLowerCase()), DatasheetFontHeight: (v) => v === 11, DatasheetBackColor: (v) => v === 16777215, DatasheetForeColor: (v) => v === 0,
  DatasheetAlternateBackColor: (v) => v === 15921906, DatasheetGridlinesColor: (v) => v === 15263976, DatasheetGridlinesBehavior: (v) => v === 3,
};
function moot(n: string, target: PropertyTarget, kind: 'form' | 'report', x: X): boolean {
  const root = target === 'form' || target === 'report';
  if (OFF_IS_NOTHING.has(n) && root) return x.get(n) === 0 || (kind === 'report' && n !== 'FilterOnLoad' && n !== 'OrderByOn');   // a report has no datasheet view and no dividing lines
  if (/^Datasheet/.test(n) && root) return kind === 'report' || (x.get('DefaultView') !== 2 && x.get('AllowDatasheetView') === 0) || DATASHEET_USUAL[n]?.(x.get(n)) === true;
  if (n.startsWith('SplitForm') && root) return x.get('DefaultView') !== 5;   // the split view is not the form's view (and has no equivalent here: DefaultView itself is counted when it is)
  if (n === 'Left' || n === 'Top') return root;
  if (n === 'Gradient') return x.get(n) === 0;   // no gradient: the flat face a button has here
  if (n === 'UseTheme') return target === 'commandButton' || x.get(n) === 1;   // a button: followed (THEMED_BUTTON); elsewhere the themed drawing is the one there is here
  if (THEMED_BUTTON.has(n) && target === 'commandButton') return x.get('UseTheme') !== 1;
  if (n === 'Filter') return root && x.get('FilterOnLoad') === 0;   // the last filter used, not applied when the object opens
  if (n === 'TabIndex') return target === 'image';
  // Scroll Bars: a report is only printed here; a text box with a vertical bar is what a text box of several lines is here (its bar comes when the text is longer)
  if (n === 'ScrollBars') return root ? kind === 'report' : target === 'textBox' && (kind === 'report' || x.get(n) === 2);
  // the shortcut key the caption's « & » gives (access-keys.ts): said twice
  if (n === 'AccessKey') { const cap = x.get('Caption'), k = x.get(n); return typeof cap === 'string' && typeof k === 'number' && captionParts(cap).key.toLocaleUpperCase() === String.fromCharCode(k).toLocaleUpperCase() && k > 0; }
  return REPORT_NOTHING.has(n) && kind === 'report';
}
/** The property says what Access would give without it. */
function restates(b: AccessBlock, n: string, defaults: ReadonlyMap<string, AccessBlock>): boolean {
  const own = b.props.get(n);
  const fb = resolveAccess({ ...b, props: new Map() }, n, defaults);
  return fb !== undefined && fb === own;
}
const inner = (b: AccessBlock): AccessBlock[] => b.blocks.filter((x) => x.type === '').flatMap((x) => x.blocks);
const boxOf = (b: AccessBlock, c: Ctx) => POSITION.map((n) => { const v = resolveAccess(b, n, c.defaults); return typeof v === 'number' ? twips(v) : 0; }) as [number, number, number, number];
const accessName = (b: AccessBlock) => { const n = b.props.get('Name'); return typeof n === 'string' ? n : ''; };

interface Who { access: string; name: string }   // the Access name (VBA's) and the BaseCraft one

/** The props of one object (form, section or control), the events with their notes, and the counting of what is left. */
function convertObject(b: AccessBlock, target: PropertyTarget, who: Who, c: Ctx, held?: string[]): Record<string, unknown> {
  const kind = c.kind;
  const props: Record<string, unknown> = {};
  const done = new Set<string>();
  const stored = (n: string) => resolveAccess(b, n, c.defaults);
  // a font or a colour linked to the theme is the theme's, whatever is stored with it
  const x: X = { get: (n) => (c.theme && accessThemed(c.theme, n, stored)) ?? stored(n), count: (n) => bump(c.ignored, n), kept: () => c.notes.push({ code: 'expressionKept', part: who.name }) };
  for (const [from, m] of MAP) {
    const d = descriptorFor(m.to, target)!;   // BorderStyle has a form descriptor and a control one
    if (m.to === 'BorderStyle' && (from === 'BorderStyle') !== (target === 'form')) continue;   // the form's BorderStyle (window) is not the controls' line style (OldBorderStyle)
    if (!d.appliesTo.includes(target) || (d.objects && !d.objects.includes(kind)) || (from === 'Width' && target !== 'form' && target !== 'report')) continue;
    if (target === 'commandButton' && THEMED_BUTTON.has(from) && x.get('UseTheme') !== 1) { if (from === 'BackColor') props.BackColor = CLASSIC_FACE; continue; }   // a classic button: not drawn from these (moot)
    const own = b.props.has(from);
    if (d.default === undefined && !own) continue;   // no default to compare with: only what the object says
    const raw = x.get(from);
    const v = raw === undefined ? undefined : m.conv(raw, x, d);
    if (v === undefined) continue;
    done.add(from);
    if (v === null) continue;
    for (const a of m.also ?? []) done.add(a);
    if (d.editor === 'color' || m.to === 'InheritValueList' || v !== defaultFor(d, target, kind)) props[m.to] = v;   // colours: BaseCraft's defaults follow the theme, Access's do not; Inherit Value List: BaseCraft's default (off) is not Access's (on), so No is kept
  }
  if (target !== 'form') for (const n of POSITION) if (typeof x.get(n) === 'number') done.add(n);
  if (DESC.get('Picture')!.appliesTo.includes(target) && (x.get('PictureType') ?? 0) === 0) {   // an embedded picture; a shared or linked one is not carried
    const own = blockBytes(b.props.get('ImageData')), dib = blockBytes(b.props.get('PictureData'));   // ImageData: the file as it was (PNG...); PictureData: a bitmap
    const bytes = own && sniffPicture(own) ? own : dib && dibToPng(dib, PICTURE_MAX_BYTES);
    const format = bytes && bytes.length <= PICTURE_MAX_BYTES ? sniffPicture(bytes) : null;
    if (bytes && format) { props.Picture = pictureDataUrl(format, bytes); for (const n of ['PictureData', 'ImageData', 'Picture', 'PictureType']) done.add(n); }
  }
  if (target === 'commandButton' && kind === 'form' && x.get('UseTheme') === 1) {   // a themed button's colours under the pointer and held down, its own or its form's default
    for (const n of BUTTON_COLOURS) {
      const v = x.get(n), c = typeof v === 'number' ? rgb(v) : undefined;
      if (c) { props[n] = c; done.add(n); }
    }
  }
  if (target === 'textBox' || target === 'comboBox') {   // conditional formatting: ConditionalFormat14 holds every rule, ConditionalFormat (alone in an older file) the first three
    const names = ['ConditionalFormat', 'ConditionalFormat14'].filter((n) => b.props.has(n));
    const new14 = blockBytes(b.props.get('ConditionalFormat14')), old = blockBytes(b.props.get('ConditionalFormat'));
    const rules = new14 ? readConditions14(new14) : old ? readConditions(old) : null;
    let unread = false;
    const { list, whole } = rules ? conditionsOf(rules, x.get('BackStyle') === 0, () => { unread = true; }) : { list: [], whole: false };
    if (unread) x.kept();
    const text = writeConditions(list);
    if (text !== undefined) props.FormatConditions = text;
    for (const n of whole ? names : names.slice(1)) done.add(n);   // not wholly carried: counted once, under its first name
  }
  const owner = target === 'form' ? 'Form' : who.access;
  for (const ev of EVENTS) {
    const d = DESC.get(ev)!;
    const v = b.props.get(ev);
    if (typeof v !== 'string' || !d.appliesTo.includes(target) || (d.objects && !d.objects.includes(kind))) continue;
    done.add(ev);
    if (v === EVENT_PROCEDURE && c.keep) { props[ev] = v; c.notes.push({ code: 'eventProcedure', part: procedureName(kind, ev, owner) }); }
    else if (v === EVENT_PROCEDURE) c.notes.push({ code: 'eventDropped', part: `${owner}_${ev.replace(/^On/, '')}`, reason: 'procedure' });
    else if (c.keepCall && v.startsWith('=') && readEvent(v).kind === 'python' && c.keepCall(parsePythonCall(v)!.name)) props[ev] = v;   // `=Fn()`: the converted module has Fn
    else if (v === '' || v === '[Embedded Macro]') continue;   // the EmMacro block says the rest
    else if (readEvent(v).kind === 'macro') props[ev] = v;
    else c.notes.push({ code: 'eventDropped', part: v.slice(0, 80), reason: 'expression' });
  }
  for (const n of b.props.keys()) {
    const m = /^(.+)EmMacro$/.exec(n);
    if (!m || !(EVENTS as readonly string[]).includes(m[1]!)) continue;
    done.add(n);
    const v = b.props.get(n);
    const d = DESC.get(m[1]!)!;
    try {   // a defect in a macro never loses the form: the block is dropped as any other
      const rows = d.appliesTo.includes(target) && !(d.objects && !d.objects.includes(kind)) && typeof v === 'object' && 'lines' in v ? parseAccessMacro(v.lines.join('\n')) : null;
      if (!rows?.length) throw new Error('dropped');
      const { def, notes } = convertAccessMacro(rows);
      props[m[1]!] = { embedded: def };
      for (const note of notes) c.notes.push({ code: 'macroNote', part: `${owner}.${m[1]}${'part' in note ? `: ${note.part}` : ''}`, reason: note.code });
    } catch { c.notes.push({ code: 'eventDropped', part: `${owner}.${m[1]}`, reason: 'embeddedMacro' }); }
  }
  if (b.type === 'ModernChart') {
    const mc = readModernChart(b, rgb);
    Object.assign(props, mc.props);
    for (const n of mc.consumed) done.add(n);
    if (mc.rowSource.trim()) props['ChartRowSource'] = mc.rowSource;   // resolved by the import, against what it brought (never stored)
    c.notes.push({ code: 'modernChart', part: mc.summary, lost: mc.lost, fields: mc.fields });
  }
  for (const n of b.props.keys()) if (!done.has(n) && !CARRIED_ELSEWHERE.has(n) && !silent(n) && !restates(b, n, c.defaults) && !moot(n, target, kind, x)) { if (held && LAYOUT_PROPS.has(n)) held.push(n); else bump(c.ignored, n); }   // a layout property waits for the layout's fate (counted when it is left out)
  return props;
}

/** The SaveAsText properties of a control layout. LayoutGroup is a sequential index 1:1 with GroupTable; ColumnInfo (combo boxes) is unrelated. */
const FIELD_VALUE_OPS: readonly (CondOp | undefined)[] = ['between', 'notBetween', 'equal', 'notEqual', 'greater', 'less', 'greaterEqual', 'lessEqual'];
/** Access's conditional formatting rules as BaseCraft's. `whole`: false when a rule, or a part of one, has no equivalent here: a rule
 *  without its expression, a system colour BaseCraft does not know (that colour is dropped; a data bar is not read at all). « Field has
 *  focus » and « not between » are carried; a rule that is not enabled is kept, not applied (`enabled: false`).
 *  An expression BaseCraft does not read is kept as written (`kept`), as a Control Source is.
 *  `transparent`: the box's Back Style. Access then does not paint the rule's back colour (measured: a report printed to PDF). */
function conditionsOf(rules: AccessCondition[], transparent: boolean, kept: () => void): { list: FormatCondition[]; whole: boolean } {
  const canonical = (t: string) => { try { return serialize(parseCanonical(t)); } catch { kept(); return t; } };
  const list: FormatCondition[] = [];
  let whole = true;
  for (const r of rules) {
    const op = r.type === 3 ? 'dataBar' : r.type === 1 ? 'expression' : r.type === 2 ? 'hasFocus' : r.type === 0 ? FIELD_VALUE_OPS[r.operator] : undefined;
    const two = op === 'between' || op === 'notBetween';
    if (!op || (op !== 'hasFocus' && op !== 'dataBar' && !r.a.trim()) || (two && !r.b.trim())) { whole = false; continue; }
    const a = op === 'hasFocus' || !r.a.trim() ? '' : canonical(r.a), b = two || (op === 'dataBar' && r.b.trim()) ? canonical(r.b) : '';
    const fore = rgb(r.fore), back = transparent ? undefined : rgb(r.back);
    if (!fore || (!transparent && !back)) whole = false;
    const bar = op === 'dataBar' && r.bar ? { ...(r.bar.shortLimit === 1 ? { short: 'number' as const } : r.bar.shortLimit === 2 ? { short: 'percent' as const } : {}), ...(r.bar.longLimit === 1 ? { long: 'number' as const } : r.bar.longLimit === 2 ? { long: 'percent' as const } : {}), ...(r.bar.showOnly ? { only: true as const } : {}) } : undefined;
    list.push({ op, a, ...(two || op === 'dataBar' ? { b } : {}), ...(bar && Object.keys(bar).length ? { bar } : {}), ...(r.enabled ? {} : { enabled: false as const }), ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.underline ? { underline: true } : {}),
      ...(fore ? { fore } : {}), ...(back ? { back } : {}) });
  }
  return { list, whole };
}

const LAYOUT_PROPS = new Set(['GroupTable', 'LayoutGroup', 'RowStart', 'RowEnd', 'ColumnStart', 'ColumnEnd']);
/** A member of a control layout (or an empty cell: name null), as Access wrote it. `nested`: not a top-level control of a section. */
interface LCell { id: number; si: number; nested: boolean; name: string | null; label: boolean; box: [number, number, number, number]; props: Record<string, unknown>; held: string[]; slot: number[] }
const layoutId = (b: AccessBlock) => { const v = b.props.get('GroupTable'); return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined; };
const slotOf = (b: AccessBlock) => ['RowStart', 'RowEnd', 'ColumnStart', 'ColumnEnd'].map((n) => { const v = b.props.get(n); return v === undefined ? 0 : v; }) as number[];   // absent = 0
const MAX_CONTROLS = 20000;   // one converted object; beyond it the object is skipped (tooLong)
const clean = (s: string) => [...s].filter((ch) => !/[.!`[\]\u0000-\u001f\u007f-\u009f]|\p{Cs}/u.test(ch)).join('').replace(/^\s+/, '');   // eslint-disable-line no-control-regex

function nameOf(b: AccessBlock, fallback: ControlKind, c: Ctx): string {
  const n = accessName(b);
  let name = n;
  if (!isValidObjectName(n) || c.names.has(foldName(n))) {
    const cleaned = [...clean(n)].slice(0, 56).join('');   // 56 + a suffix of up to 8 digits stays within the 64
    const base = isValidObjectName(cleaned) ? cleaned : fallback;
    const fb = foldName(base);
    let i = c.nextSuffix.get(fb) ?? 0;   // 0: the base itself, then base1, base2...
    while (c.names.has(foldName(i ? base + i : base))) i++;
    c.nextSuffix.set(fb, i + 1);
    name = i ? base + i : base;
    c.notes.push({ code: 'controlRenamed', part: n, reason: name });
  }
  c.names.add(foldName(name));
  return name;
}

/** A control and, right after it, its attached labels. `page`: the tab page it sits on. */
function control(b: AccessBlock, c: Ctx, page?: number, atTop = false): ControlDef[] {
  if (b.type === 'EmptyCell') {   // not a control: a cell of its layout
    const id = layoutId(b);
    if (id !== undefined) c.cells.push({ id, si: c.sec, nested: !atTop, name: null, label: false, box: boxOf(b, c), slot: slotOf(b), held: [],
      props: convertObject(b, 'emptyCell', { access: '', name: '' }, { ...c, ignored: new Map(), notes: [] }, []) });   // its own counting and notes are dropped: an empty cell was never counted
    return [];
  }
  if (++c.made > MAX_CONTROLS) throw new AccessTextError('tooLong');
  const known = KINDS.get(b.type);
  const kind: ControlKind = known ?? 'label';
  const name = nameOf(b, kind, c);
  const [left, top_, width, height] = boxOf(b, c);
  const kids = inner(b);
  const def: ControlDef = { kind, name, left, top: top_, width, height, props: {} };
  const held: string[] = [];
  if (known) def.props = convertObject(b, kind, { access: accessName(b) || name, name }, c, held);
  else {
    def.props = { Caption: name, BorderStyle: 'solid' };
    c.notes.push({ code: 'controlReplaced', part: name, reason: b.type });
  }
  if (page !== undefined) def.props.PageIndex = page;
  const id = layoutId(b);
  if (id === undefined) for (const n of held) bump(c.ignored, n);
  else c.cells.push({ id, si: c.sec, nested: !atTop, name, label: b.type === 'Label', box: [left, top_, width, height], props: def.props, held, slot: slotOf(b) });
  if (b.type === 'Tab') {
    const pages: string[] = [], pageProps: Record<string, unknown>[] = [];
    def.children = [];
    inner(b).filter((p) => p.type === 'Page').forEach((p, i) => {
      const cap = p.props.get('Caption');
      pages.push(typeof cap === 'string' && cap ? cap : accessName(p) || `Page${i + 1}`);
      // the page object: its name (code addresses it), Visible, Enabled and its two texts
      const own: Record<string, unknown> = {}, pn = accessName(p);
      if (pn && isValidObjectName(pn)) own.Name = pn;
      if (p.props.get('Visible') === 0) own.Visible = false;
      if (p.props.get('Enabled') === 0) own.Enabled = false;
      for (const k of ['ControlTipText', 'StatusBarText']) { const v = p.props.get(k); if (typeof v === 'string' && v) own[k] = v; }
      pageProps.push(own);
      def.children!.push(...inner(p).flatMap((k) => control(k, c, i)));
    });
    def.props.Pages = pages;
    if (pageProps.some((o) => Object.keys(o).length)) def.props.PageProps = pageProps;
  } else if (b.type === 'OptionGroup') def.children = kids.filter((k) => k.type !== 'Label').flatMap((k) => control(k, c));
  return [def, ...kids.filter((k) => k.type === 'Label').flatMap((k) => control(k, c, page, atTop))];
}

const LAYOUT_TOLERANCE = 15;   // twips (1 px): how far a member may move when its layout is rebuilt; Access's own rounding in a layout is a few twips (gaps of 58..68 for a nominal 60)
const MAX_SLOTS = 1_000_000;   // rows x columns of one layout
const uint = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const padOf = (props: Record<string, unknown>, side: string) => { const v = props[`${side}Padding`]; return uint(v) ? v : 0; };
const mean = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
/** The n + 1 edges of n consecutive lines, each the mean of the outer edges the cells give it (a cell covering lines from..to gives lo to edge `from`, hi to edge `to + 1`).
 *  An edge inside a span has no witness: it is interpolated; an edge below the one before it (rounding noise) takes its value: the caller's fit check judges the result. */
function edgesOf(n: number, items: { from: number; to: number; lo: number; hi: number }[]): number[] {
  const pool = Array.from({ length: n + 1 }, () => [] as number[]);
  for (const i of items) { pool[i.from]!.push(i.lo); pool[i.to + 1]!.push(i.hi); }
  const e = pool.map((q) => (q.length ? mean(q) : NaN));   // edges 0 and n always have a witness
  for (let i = 1; i < n; i++) if (Number.isNaN(e[i]!)) {
    let k = i; while (Number.isNaN(e[k]!)) k++;
    for (let j = i; j < k; j++) e[j] = Math.round(e[i - 1]! + (e[k]! - e[i - 1]!) * (j - i + 1) / (k - i + 1));
  }
  return e.map((v, i) => (i && v < e[i - 1]! ? e[i - 1]! : v));
}
const gtIn = (b: AccessBlock): number[] => [...(layoutId(b) === undefined ? [] : [layoutId(b)!]), ...b.blocks.flatMap(gtIn)];

/** One Access layout (its cells) as a BaseCraft one with no gaps, or the reason it is not sound. The members' fit is checked by the caller. */
function buildLayout(cells: LCell[], refs: SectionRef[]): Omit<Layout, 'id'> | string {
  if (cells.some((x) => x.nested)) return 'nested';
  if (cells.some((x) => x.slot.some((v) => !uint(v)) || x.slot[1]! < x.slot[0]! || x.slot[3]! < x.slot[2]!)) return 'number';
  const [nr, nc] = [Math.max(...cells.map((x) => x.slot[1]!)) + 1, Math.max(...cells.map((x) => x.slot[3]!)) + 1];
  if (nr * nc > MAX_SLOTS || cells.reduce((a, x) => a + (x.slot[1]! - x.slot[0]! + 1) * (x.slot[3]! - x.slot[2]! + 1), 0) !== nr * nc) return 'slots';
  const seen = new Uint8Array(nr * nc), section: (SectionRef | undefined)[] = new Array(nr).fill(undefined);
  for (const x of cells) {
    const [r0, r1, c0, c1] = x.slot as [number, number, number, number];
    for (let r = r0; r <= r1; r++) {
      if (section[r] !== undefined && section[r] !== refs[x.si]) return 'rowSection';
      section[r] = refs[x.si];
      for (let k = c0; k <= c1; k++) { if (seen[r * nc + k]) return 'slots'; seen[r * nc + k] = 1; }
    }
  }
  const rowsOf = new Map<SectionRef, number[]>();   // the rows of each section, in order
  section.forEach((ref, r) => rowsOf.set(ref!, [...(rowsOf.get(ref!) ?? []), r]));
  const pad = (x: LCell, side: string) => padOf(x.props, side);
  const outer = (x: LCell) => ({ l: x.box[0] - pad(x, 'Left'), t: x.box[1] - pad(x, 'Top'), r: x.box[0] + x.box[2] + pad(x, 'Right'), b: x.box[1] + x.box[3] + pad(x, 'Bottom') });
  const colEdges = edgesOf(nc, cells.map((x) => ({ from: x.slot[2]!, to: x.slot[3]!, lo: outer(x).l, hi: outer(x).r })));
  if (colEdges[0]! < 0) return 'geometry';
  // BaseCraft insets a column / row by the largest padding among its non-spanning cells: the content size is what is left
  // (layoutPads); a column / row of merged cells only takes the outer padding of the cells that start or end on it
  const linePad = (lo: number, hi: number) => (side: string, i: number) => {
    const one = cells.filter((x) => x.slot[lo] === i && x.slot[hi] === i);
    return Math.max(0, ...(one.length ? one : cells.filter((x) => x.slot[side === 'Left' || side === 'Top' ? lo : hi] === i)).map((x) => pad(x, side)));
  };
  const colPad = linePad(2, 3), rowPad = linePad(0, 1);
  const cols = colEdges.slice(0, -1).map((e, c) => colEdges[c + 1]! - e - colPad('Left', c) - colPad('Right', c));
  const rows: Layout['rows'] = new Array(nr), tops: Record<SectionRef, number> = {};
  for (const [ref, list] of rowsOf) {
    const e = edgesOf(list.length, cells.filter((x) => refs[x.si] === ref).map((x) => ({ from: list.indexOf(x.slot[0]!), to: list.indexOf(x.slot[1]!), lo: outer(x).t, hi: outer(x).b })));
    if (e[0]! < 0) return 'geometry';
    tops[ref] = e[0]!;
    list.forEach((r, k) => { rows[r] = { section: ref, height: e[k + 1]! - e[k]! - rowPad('Top', r) - rowPad('Bottom', r) }; });
  }
  if (cols.some((w) => w < 0) || rows.some((r) => r.height < 0)) return 'geometry';
  const first = section[0]!;
  // ponytail: no property says stacked or tabular; measured against Control.Layout on 214 real layouts (63 tabular, 151 stacked, no exception): tabular is a layout of one row in each of two sections or more,
  // headings (labels, empty cells) in the first section; a stacked layout cut in two sections by hand, one row per section, would be read as tabular
  const tabular = rowsOf.size > 1 && nr === rowsOf.size && cells.every((x) => refs[x.si] !== first || x.label || x.name === null);
  const laid: LayoutCell[] = cells.map((x) => {
    const [r0, r1, c0, c1] = x.slot as [number, number, number, number];
    const kept = x.name === null ? Object.entries(x.props).filter(([k, v]) => CELL_PROPS.includes(k) && (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))) : [];
    return { row: r0, col: c0, ...(r1 > r0 ? { rowSpan: r1 - r0 + 1 } : {}), ...(c1 > c0 ? { colSpan: c1 - c0 + 1 } : {}), control: x.name, ...(kept.length ? { props: Object.fromEntries(kept) as CellProps } : {}) };
  }).sort((a, b) => a.row - b.row || a.col - b.col);
  return { kind: tabular ? 'tabular' : 'stacked', left: colEdges[0]!, tops, cols, rows, cells: laid, rowGap: 0, colGap: 0 };
}

const NO_DEFAULTS: ReadonlyMap<string, AccessBlock> = new Map();
const LEVEL_PROPS = new Set(['ControlSource', 'GroupHeader', 'GroupFooter', 'SortOrder', 'KeepTogether', 'GroupOn', 'GroupInterval']);
const MAX_LEVELS = 10;   // Access's own limit
const KEEP = ['no', 'wholeGroup', 'withFirstDetail'] as const;
/** The group levels (BreakLevel blocks, in order); the level props are counted as ignored here, as an object's are. */
function levelsOf(blocks: AccessBlock[], c: Ctx): GroupLevel[] {
  return blocks.map((b) => {
    const get = (n: string) => resolveAccess(b, n, NO_DEFAULTS);   // a BreakLevel is never a default block
    const src = b.props.get('ControlSource');
    const x: X = { get, count: () => {}, kept: () => c.notes.push({ code: 'expressionKept', part: 'grouping' }) };
    const kt = get('KeepTogether');
    if (get('GroupOn') !== 0) bump(c.ignored, 'GroupOn');
    if (get('GroupInterval') !== 1) bump(c.ignored, 'GroupInterval');
    for (const n of b.props.keys()) if (!LEVEL_PROPS.has(n) && !silent(n)) bump(c.ignored, n);
    return { expression: typeof src === 'string' ? (controlSource(src, x, DESC.get('ControlSource')!) as string) : '', order: get('SortOrder') === 0 ? 'asc' : 'desc',
      header: get('GroupHeader') === 1, footer: get('GroupFooter') === 1, keepTogether: (typeof kt === 'number' && KEEP[kt]) || 'no' };
  });
}

/** The layouts of the document: every Access layout that is sound and whose members the rebuilt grid gives back to LAYOUT_TOLERANCE (the document is then reflowed, so that
 *  a later reflow changes nothing); the six layout properties of the members of the others are counted as ignored. */
function withLayoutsOf(doc: DesignDoc, c: Ctx, refs: SectionRef[]): { doc: DesignDoc; stats: ConvertedDesign['layouts'] } {
  const byId = new Map<number, LCell[]>();
  for (const x of c.cells) byId.set(x.id, [...(byId.get(x.id) ?? []), x]);
  const stats: ConvertedDesign['layouts'] = { carried: 0, left: [], shift: 0 };
  const sound: Layout[] = [], members = new Map<string, string>();   // member name → layout id
  for (const [id, cells] of [...byId].sort((a, b) => a[0] - b[0])) {
    const built = c.badIds.has(id) ? 'dropped' : buildLayout(cells, refs);
    let why = typeof built === 'string' ? built : undefined, shift = 0;
    if (typeof built !== 'string') {
      const layout: Layout = { id: `L${sound.length + 1}`, ...built };
      const names = new Set(cells.flatMap((x) => (x.name === null ? [] : [x.name])));
      const done = reflow(withLayouts(doc, [layout]));
      for (const [i, s] of done.sections.entries()) for (const k of s.controls) {
        const o = doc.sections[i]!.controls.find((x) => x.name === k.name)!;
        if (names.has(k.name)) shift = Math.max(shift, Math.abs(k.left - o.left), Math.abs(k.top - o.top), Math.abs(k.width - o.width), Math.abs(k.height - o.height));
      }
      if (shift > LAYOUT_TOLERANCE) why = 'fit'; else if (readLayouts(withLayouts(doc, [layout])).length !== 1) why = 'unread';
      else { sound.push(layout); for (const n of names) members.set(n, layout.id); stats.carried++; stats.shift = Math.max(stats.shift, shift); }
    }
    if (why !== undefined) { stats.left.push(why); for (const x of cells) for (const n of x.held) bump(c.ignored, n); }
  }
  if (!sound.length) return { doc, stats };
  const tagged: DesignDoc = { ...doc, sections: doc.sections.map((s) => ({ ...s, controls: s.controls.map((k) => (members.has(k.name) ? { ...k, props: { ...k.props, LayoutID: members.get(k.name)! } } : k)) })) };
  return { doc: reflow(withLayouts(tagged, sound)), stats };
}

/** A form whose view is a PivotChart (Northwind's chart subforms) gets a chart control over its detail section, and the controls bound to the pivot
 *  table's fields (the ones Access makes for it, shown only in the form view it then hides) are hidden: all of them when they are all pivot fields, else
 *  only those. The form's other controls are kept. The chart's source is the form's, set by the import once resolved. A PivotTable view is not carried. */
function pivotChartOf(root: AccessBlock, doc: DesignDoc, c: Ctx): void {
  const xml = root.props.get('PivotChartXML'), table = root.props.get('PivotTableXML');
  if (typeof table !== 'string') return;
  const detail = doc.sections.find((s) => s.kind === 'detail');
  if (!detail) return;
  const all = flatten(detail.controls);
  const fields = pivotFieldNames(table);
  const bound = (k: ControlDef): boolean => k.kind !== 'label' && fields.has(String(k.props.ControlSource ?? k.name).replace(/^\[(.*)\]$/, '$1').toLowerCase());
  const shown = all.filter((k) => k.kind !== 'label' && k.kind !== 'chart');
  const generated = shown.length > 0 && shown.every(bound);   // no control at all is not "all pivot fields"
  const view = root.props.get('DefaultView');
  if (typeof xml !== 'string') {   // a PivotTable form: not carried
    if (view === 3 || generated) c.notes.push({ code: 'pivotTable' });
    return;
  }
  if (view !== 4 && root.props.get('Tag') !== 'PivotChart' && !generated) return;   // a form with controls of its own keeps them
  const pc = readPivotChart(xml, table);
  if (!pc) { c.notes.push({ code: 'pivotChartNotRead' }); return; }
  // the controls to hide: every one when all are pivot fields, else those bound to a pivot field and their attached labels (`<name>_Label`)
  const hide = generated ? all : all.filter((k) => bound(k) || all.some((o) => bound(o) && foldName(k.name) === foldName(`${o.name}_Label`)));
  for (const k of hide) k.props.Visible = false;
  if (hide.length) c.notes.push({ code: 'pivotHidden', n: hide.length });
  const width = typeof root.props.get('Width') === 'number' && (root.props.get('Width') as number) > 0 ? root.props.get('Width') as number : 9000;
  const height = Math.round(width / (pc.ratio ?? 1.667));
  let name = 'PivotChart', i = 0;
  while (c.names.has(foldName(name))) name = `PivotChart${++i}`;
  c.names.add(foldName(name));
  detail.controls.push({ kind: 'chart', name, left: 0, top: 0, width, height, props: { ...pc.props } });
  detail.height = Math.max(detail.height, height);
  c.ignored.delete('PivotChartXML'); c.ignored.delete('PivotTableXML');
  c.notes.push({ code: 'pivotChart', part: pc.summary, lost: pc.lost, fields: pc.fields });   // fields: what the chart reads, for the import to check against its source
}
const flatten = (list: ControlDef[]): ControlDef[] => list.flatMap((k) => [k, ...flatten(k.children ?? [])]);

/** Throws AccessTextError (from the reader) and nothing else. The document it returns passes validateDesignDoc.
 *  `keepProcedures`: an event holding `[Event Procedure]` keeps it (the caller imports the code-behind) and gives the note `eventProcedure`.
 *  `keepCall`: an event holding `=Fn(...)` keeps it when `keepCall('Fn')` (the caller converted a module that has Fn).
 *  `theme`: the theme of the database the text comes from; without it a font or colour linked to the theme is the one stored. */
export function convertAccessDesign(text: string, kind: 'form' | 'report', opts?: { keepProcedures?: boolean; keepCall?: (fn: string) => boolean; theme?: AccessTheme | null }): ConvertedDesign {
  const t = parseAccessText(text);
  if (t.root.type !== (kind === 'form' ? 'Form' : 'Report')) throw new AccessTextError('noRoot');
  const items = t.root.blocks.find((b) => b.type === '')?.blocks ?? [];
  const secs: ReadonlyMap<string, SectionKind | 'dropped'> = kind === 'form' ? FORM_SECTIONS : REPORT_SECTIONS;
  const first = items.findIndex((b) => secs.has(b.type));
  const preamble = first < 0 ? items : items.slice(0, first);
  const defaults = new Map<string, AccessBlock>();
  for (const b of preamble) if (!defaults.has(b.type) && !(kind === 'report' && b.type === 'BreakLevel')) defaults.set(b.type, b);
  const c: Ctx = { kind, defaults, ...(opts?.theme ? { theme: opts.theme } : {}), ignored: new Map(), notes: [], keep: opts?.keepProcedures === true, keepCall: opts?.keepCall, names: new Set(), nextSuffix: new Map(), made: 0, sec: 0, cells: [], badIds: new Set() };
  const dropped = (b: AccessBlock) => { for (const id of gtIn(b)) c.badIds.add(id); };   // a layout with a member in a section the import drops is not whole
  const props = convertObject(t.root, kind, { access: kind === 'form' ? 'Form' : 'Report', name: kind === 'form' ? 'Form' : 'Report' }, c);
  const levels = kind === 'report' ? levelsOf(preamble.filter((b) => b.type === 'BreakLevel'), c) : [];
  // Access writes the headers outermost first and the footers innermost first
  const headerLevels = levels.flatMap((l, i) => (l.header ? [i] : []));
  const footerLevels = levels.flatMap((l, i) => (l.footer ? [i] : [])).reverse();
  const seen = new Set<SectionKind>();
  const picked: { b: AccessBlock; kind: SectionKind; level?: number }[] = [];
  let nh = 0, nf = 0;
  if (first >= 0) for (const b of items.slice(first)) {
    const s = secs.get(b.type);
    if (s === 'dropped' || (s && seen.has(s) && s !== 'groupHeader' && s !== 'groupFooter')) { c.notes.push({ code: 'sectionDropped', part: b.type }); dropped(b); }   // the first one wins
    else if (s === 'groupHeader' || s === 'groupFooter') {
      const level = (s === 'groupHeader' ? headerLevels[nh++] : footerLevels[nf++]);
      if (level === undefined) { c.notes.push({ code: 'sectionDropped', part: b.type }); dropped(b); }
      else picked.push({ b, kind: s, level });
    } else if (s) { seen.add(s); picked.push({ b, kind: s }); }
  }
  for (const [flag, list, n] of [['header', headerLevels, nh], ['footer', footerLevels, nf]] as const) for (const i of list.slice(n)) levels[i]![flag] = false;
  // a level without a key, or beyond the tenth, goes with its sections (after the pairing, which is Access's)
  const gone = new Set<number>();
  let kept = 0;
  levels.forEach((l, i) => { if (l.expression === '' || ++kept > MAX_LEVELS) gone.add(i); });
  if (gone.size) {
    const to = new Map<number, number>();
    levels.forEach((_, i) => { if (!gone.has(i)) to.set(i, to.size); });
    for (let i = 0; i < gone.size; i++) c.notes.push({ code: 'sectionDropped', part: 'BreakLevel' });
    levels.splice(0, levels.length, ...levels.filter((_, i) => !gone.has(i)));
    for (let i = picked.length - 1; i >= 0; i--) {
      const lv = picked[i]!.level;
      if (lv === undefined) continue;
      if (gone.has(lv)) dropped(picked.splice(i, 1)[0]!.b); else picked[i]!.level = to.get(lv);
    }
  }
  const sections: SectionDef[] = picked.map(({ b, kind: k, level }, i) => {
    c.sec = i;
    return { kind: k, height: boxOf(b, c)[3], props: convertObject(b, k, { access: accessName(b) || b.type, name: accessName(b) || b.type }, c),
      controls: inner(b).flatMap((k2) => control(k2, c, undefined, true)), ...(level === undefined ? {} : { groupLevel: level }) };
  });
  const refs = sections.map(sectionRef);
  if (!seen.has('detail')) {   // BaseCraft wants a detail: an empty one, before the first section that follows it
    const at = sections.findIndex((s) => ['groupFooter', 'pageFooter', 'reportFooter', 'formFooter'].includes(s.kind));
    sections.splice(at < 0 ? sections.length : at, 0, { kind: 'detail', height: 0, props: {}, controls: [] });
  }
  if (kind === 'report') {
    if (levels.length) props.grouping = levels;
    const pg = accessPage(blockBytes(t.root.props.get('PrtMip')), blockBytes(t.root.props.get('PrtDevMode')));
    if (!pg) c.notes.push({ code: 'pageDefault' });
    else {
      props.pageSetup = pg.page;
      const d = DEFAULT_COLUMNS;
      if (pg.columns.count !== d.count || pg.columns.spacing !== d.spacing || pg.columns.across !== d.across) props.columns = pg.columns;
    }
  }
  const rs = t.root.props.get('RecordSource');
  const { doc, stats } = withLayoutsOf({ formatVersion: '1.0', recordSource: null, props, sections }, c, refs);
  if (kind === 'form') pivotChartOf(t.root, doc, c);
  return { doc, layouts: stats, recordSource: typeof rs === 'string' ? rs : '', ignored: c.ignored, notes: c.notes, code: t.code.trim() === '' ? null : t.code };
}
