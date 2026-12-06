// Catalogue fermé des propriétés de l'étape A (spec 4.7, contrat 1.4), qui pilote la feuille de propriétés (A4, A5).
// Noms invariants = noms anglais d'Access. Libellés : prop.<Nom> ; valeurs d'une liste : propValue.<Nom>.<valeur>
// (une valeur sans clé, comme DecimalPlaces '0'…'15', s'affiche telle quelle).
// Valeurs stockées (contrat 1.4) : longueurs en twips, couleurs ColorValue (colors.ts), expressions canoniques.
// A4 et A5 ajoutent leurs entrées en fin de tableau, seulement si le nom n'existe pas : un nom n'a qu'un descripteur.
import { CHART_TYPES } from '../chart/spec';
import { CONTROL_KINDS, SECTION_KINDS, type ControlKind, type SectionKind } from './model';

export type PropertyTarget = 'form' | 'report' | 'emptyCell' | SectionKind | ControlKind;
export type PropertyEditorKind = 'text' | 'number' | 'twips' | 'bool' | 'enum' | 'color' | 'expression' | 'criteria'
  | 'controlSource' | 'recordSource' | 'rowSource' | 'objectName' | 'fieldList' | 'picture' | 'textList' | 'event' | 'font'
  | 'chart' /* ChartSource, ChartAxis, ChartValues, ChartSeries : édités dans les paramètres du graphique, la feuille les montre en lecture seule */;
/** A per-target default key: a target, or a target inside a form or a report (C5; sections allowed too, e.g. `report:detail`). */
export type DefaultKey = PropertyTarget | `${'form' | 'report'}:${SectionKind | ControlKind}`;
export interface PropertyDescriptor { name: string; tab: 'format' | 'data' | 'event' | 'other'; editor: PropertyEditorKind;
  appliesTo: PropertyTarget[]; default?: unknown; defaults?: Partial<Record<DefaultKey, unknown>>;
  options?: string[]; min?: number; max?: number; integer?: boolean /* a whole number (Access) */; labelKey: string /* prop.<Nom> */
  /** The kind of object the property belongs to; absent: both. A section kind is shared by forms and reports (`detail`): this tells them apart. */
  objects?: ('form' | 'report')[] }

/** The default of `d` for one target, the most specific first: `<objectKind>:<target>`, then `<target>`, then `default`.
 *  Access defaults differ by control kind and between forms and reports. */
export function defaultFor(d: PropertyDescriptor, target: PropertyTarget, objectKind?: 'form' | 'report'): unknown {
  const keys: string[] = objectKind && target !== 'form' && target !== 'report' ? [`${objectKind}:${target}`, target] : [target];
  for (const k of keys) if (d.defaults !== undefined && Object.hasOwn(d.defaults, k)) return d.defaults[k as DefaultKey];
  return d.default;
}

const BOUND: ControlKind[] = ['textBox', 'checkBox', 'optionGroup', 'comboBox', 'listBox', 'toggleButton'];
const LISTS: ControlKind[] = ['comboBox', 'listBox'];
const TEXT: ControlKind[] = ['label', 'textBox', 'comboBox', 'listBox', 'commandButton', 'toggleButton'];
const BOXED: ControlKind[] = ['label', 'textBox', 'comboBox', 'listBox', 'optionGroup', 'commandButton', 'toggleButton', 'rectangle', 'image', 'subform', 'navigationControl'];   // le graphique a ses propres lignes (ChartBack*, ChartBorder*)
const BORDERED: ControlKind[] = ['label', 'textBox', 'checkBox', 'comboBox', 'listBox', 'optionGroup', 'rectangle', 'line', 'image', 'subform', 'attachment', 'commandButton'];
/** Controls that take the keyboard focus in the tab order (Tab Stop, Tab Index, Status Bar Text). */
const INPUTS: ControlKind[] = [...BOUND, 'commandButton'];
const CLICKABLE: ControlKind[] = ['label', 'textBox', 'comboBox', 'listBox', 'checkBox', 'optionGroup', 'optionButton', 'commandButton', 'toggleButton', 'image', 'tabControl', 'chart'];
const FOCUSABLE: ControlKind[] = [...INPUTS, 'optionButton', 'subform']; // Enter/Exit: the option group has them, the tab control does not
// Got/Lost Focus: the option group itself has none (its buttons do); the form has On Got Focus, which Access fires only when no control can take the focus
const GOT_FOCUS: PropertyTarget[] = ['textBox', 'checkBox', 'comboBox', 'listBox', 'commandButton', 'toggleButton', 'optionButton'];
/** Page header and footer can neither grow, shrink, keep together nor force a page (as in Access). */
const FLOWING: SectionKind[] = SECTION_KINDS.filter((s) => s !== 'pageHeader' && s !== 'pageFooter');
/** The report sections that fire On Format and On Print. */
const REPORT_SECTIONS: SectionKind[] = ['reportHeader', 'pageHeader', 'groupHeader', 'detail', 'groupFooter', 'pageFooter', 'reportFooter'];
/** Every control but the page break can sit in a layout: gridlines, margins, padding and anchors (L4). */
const LAID_OUT = CONTROL_KINDS.filter((k) => k !== 'pageBreak');
const GRIDLINED = LAID_OUT.filter((k) => k !== 'line');   // print never drew gridlines on a line
/** The kinds whose text inset a margin moves (the others ignore *Margin). */
const MARGINED: PropertyTarget[] = ['label', 'textBox', 'comboBox', 'listBox'];
/** Targets that take a picture (F3): embedded in the document or shared from the gallery. */
const PICTURED: PropertyTarget[] = ['form', 'report', 'image', 'commandButton'];
const SIDES = ['Top', 'Bottom', 'Left', 'Right'];
const each = <T>(keys: DefaultKey[], v: T): Partial<Record<DefaultKey, T>> => Object.fromEntries(keys.map((k) => [k, v]));

type Tab = PropertyDescriptor['tab'];
type Extra = Pick<PropertyDescriptor, 'options' | 'min' | 'max' | 'integer' | 'defaults' | 'objects'>;
const p = (name: string, tab: Tab, editor: PropertyEditorKind, appliesTo: PropertyTarget[], def?: unknown, extra: Extra = {}): PropertyDescriptor => ({
  name, tab, editor, appliesTo, ...(def === undefined ? {} : { default: def }), ...extra, labelKey: `prop.${name}`,
});

/** Control events fire in Form view only: a report control has none (Global Constraints). */
const FORM_ONLY: Extra = { objects: ['form'] };

export const PROPERTY_CATALOG: PropertyDescriptor[] = [
  // Format
  p('Caption', 'format', 'text', ['form', 'report', 'label', 'commandButton', 'toggleButton', 'optionGroup', 'tabControl'], ''),
  p('DefaultView', 'format', 'enum', ['form'], 'single', { options: ['single', 'continuous', 'datasheet'] }),
  p('AllowFormView', 'format', 'bool', ['form'], true), // Form view can be entered (Access refuses both this and Allow Datasheet View off: Form view then stays)
  p('AllowDatasheetView', 'format', 'bool', ['form'], true), // Datasheet view can be entered
  p('AllowLayoutView', 'format', 'bool', ['form', 'report'], true), // Layout view (Mode Page) can be entered
  p('NavigationButtons', 'format', 'bool', ['form'], true),
  p('Width', 'format', 'twips', ['form', 'report', ...CONTROL_KINDS], 6994), // a control's width is ControlDef.width
  p('GridX', 'format', 'number', ['form', 'report'], 4, { min: 1, max: 16, integer: true }), // grid points per cm
  p('GridY', 'format', 'number', ['form', 'report'], 4, { min: 1, max: 16, integer: true }),
  p('Visible', 'format', 'bool', [...SECTION_KINDS, ...CONTROL_KINDS], true),
  p('Format', 'format', 'text', ['textBox', 'comboBox'], ''),
  p('ShowDatePicker', 'format', 'enum', ['textBox'], 'forDates', { options: ['forDates', 'never'] }),
  p('DecimalPlaces', 'format', 'enum', ['textBox', 'comboBox'], 'auto', { options: ['auto', ...Array.from({ length: 16 }, (_, i) => String(i))] }),
  p('ColumnCount', 'format', 'number', LISTS, 1, { min: 1, max: 20, integer: true }),
  p('ColumnWidths', 'format', 'text', LISTS, ''), // integer twips separated by ';' (as Access stores them), shown in cm
  p('ColumnHeads', 'format', 'bool', LISTS, false), // a value list's first row, a table's captions (A2's Lookup tab)
  p('ColumnWidth', 'format', 'twips', BOUND.filter((k) => k !== 'toggleButton'), undefined, FORM_ONLY), // a form control's Datasheet-view column width, integer twips > 0 (absent: automatic)
  p('ColumnOrder', 'format', 'number', BOUND.filter((k) => k !== 'toggleButton'), undefined, { ...FORM_ONLY, min: 1, integer: true }), // a form control's place among the Datasheet-view columns, from 1 as Access's object model (absent: by tab order, after those that have one; views.ts datasheetColumns)
  p('BackStyle', 'format', 'enum', BOXED, 'normal', {
    options: ['normal', 'transparent'], defaults: { ...each(['label', 'optionGroup', 'rectangle'], 'transparent'), 'report:textBox': 'transparent', 'report:comboBox': 'transparent' },
  }),
  // A report prints on white whatever the theme (C5). Its controls keep theme tokens for ForeColor and BorderColor (and
  // BackColor, drawn only when BackStyle is normal): a report always resolves them with resolveColor(v, 'light').
  p('BackColor', 'format', 'color', [...SECTION_KINDS, ...BOXED], 'theme:surface', {
    defaults: { ...each(SECTION_KINDS.map((s) => `report:${s}` as const), '#ffffff'), 'report:commandButton': '#e1e1e1', 'report:toggleButton': '#e1e1e1' },   // a printed button has a grey face
  }),
  // Every other row of the Detail (a continuous form, a printed form, a report) and every other group of a group header or footer, as in Access; absent: no alternation.
  p('AlternateBackColor', 'format', 'color', ['detail', 'groupHeader', 'groupFooter']),
  p('BorderStyle', 'format', 'enum', BORDERED, 'solid', {
    options: ['transparent', 'solid', 'dashed', 'dotted'], defaults: { label: 'transparent', 'report:textBox': 'transparent', 'report:comboBox': 'transparent', 'report:label': 'transparent' },
  }),
  p('SpecialEffect', 'format', 'enum', BORDERED.filter((k) => k !== 'line' && k !== 'checkBox'), 'flat', { options: ['flat', 'raised', 'sunken', 'etched', 'shadowed', 'chiseled'] }), // Access's Special Effect: drawn by the form views (forms draw it as a border, reports print it as one)
  p('BorderWidth', 'format', 'number', BORDERED, 0, { min: 0, max: 6, integer: true }), // px; 0 = hairline, drawn 1 px wide as in Access
  p('BorderColor', 'format', 'color', BORDERED, 'theme:border'),
  p('Shape', 'format', 'enum', ['commandButton'], 'rounded', { options: ['rounded', 'rectangle'], ...FORM_ONLY }), // the corners; a printed button is a rectangle
  // A command button under the pointer, then held down (form.css .frun-looks). Absent: Hover as the button is, Pressed as Hover.
  p('HoverColor', 'format', 'color', ['commandButton'], undefined, FORM_ONLY),
  p('PressedColor', 'format', 'color', ['commandButton'], undefined, FORM_ONLY),
  p('HoverForeColor', 'format', 'color', ['commandButton'], undefined, FORM_ONLY),
  p('PressedForeColor', 'format', 'color', ['commandButton'], undefined, FORM_ONLY),
  ...SIDES.flatMap((s) => [
    p(`GridlineStyle${s}`, 'format', 'enum', GRIDLINED, 'transparent', { options: ['transparent', 'solid', 'dashed', 'dotted'] }),
    p(`GridlineWidth${s}`, 'format', 'number', GRIDLINED, 1, { min: 0, max: 6, integer: true }),
    p(`${s}Margin`, 'format', 'twips', MARGINED, 0),
    p(`${s}Padding`, 'format', 'twips', LAID_OUT, 0),
  ]),
  p('GridlineColor', 'format', 'color', GRIDLINED, '#a6a6a6'),
  p('HorizontalAnchor', 'format', 'enum', LAID_OUT, 'left', { options: ['left', 'right', 'both'] }),
  p('VerticalAnchor', 'format', 'enum', LAID_OUT, 'top', { options: ['top', 'bottom', 'both'] }),
  p('ForeColor', 'format', 'color', TEXT, 'theme:text'),
  p('FontName', 'format', 'font', TEXT, '(Body)'), // '(Body)' / '(Headings)' : polices du thème (fonts.ts resolveThemeFont); fonts.ts: EMBEDDED_FONTS first, then any name (resolveFont: not portable)
  p('FontSize', 'format', 'number', TEXT, 10, { min: 6, max: 72, integer: true }), // pt
  p('FontWeight', 'format', 'enum', TEXT, 'normal', { options: ['normal', 'bold'] }),
  p('FontItalic', 'format', 'bool', TEXT, false),
  p('FontUnderline', 'format', 'bool', TEXT, false),
  p('TextAlign', 'format', 'enum', ['label', 'textBox', 'comboBox'], 'general', { options: ['general', 'left', 'center', 'right'] }),
  p('CanGrow', 'format', 'bool', [...FLOWING, 'textBox', 'subform'], false, { defaults: { 'report:subform': true } }), // a subreport grows (Access)
  p('CanShrink', 'format', 'bool', [...FLOWING, 'textBox', 'subform'], false),
  p('KeepTogether', 'format', 'bool', FLOWING, false, { defaults: { groupHeader: true, 'report:detail': true } }), // as in Access
  p('RepeatSection', 'format', 'bool', ['groupHeader'], false),
  p('ForceNewPage', 'format', 'enum', FLOWING, 'none', { options: ['none', 'before', 'after', 'beforeAndAfter'] }),
  // Data
  p('RecordSource', 'data', 'recordSource', ['form', 'report']), // edited into DesignDoc.recordSource, never stored in props
  p('AllowAdditions', 'data', 'bool', ['form'], true),
  p('AllowEdits', 'data', 'bool', ['form'], true),
  p('AllowDeletions', 'data', 'bool', ['form'], true),
  p('AllowFilters', 'data', 'bool', ['form'], true), // No: no sort or filter command, drop-down or Toggle Filter for the user (code still filters)
  p('DataEntry', 'data', 'bool', ['form'], false), // opens on a new record and shows no existing one (record-controller dataEntry); Remove Sort shows them all
  p('OrderBy', 'data', 'text', ['form'], ''), // the sort the form opens with: `Field [DESC], ...` (form-props parseOrderBy)
  p('ControlSource', 'data', 'controlSource', [...BOUND, 'attachment'], ''), // a field name, or `=` + canonical expression
  p('InputMask', 'data', 'text', ['textBox'], ''), // Access's mask syntax (expr/input-mask); a form: a bound text box is typed through it; a report: a text is shown through it
  p('TextFormat', 'data', 'enum', ['textBox'], 'auto', { options: ['auto', 'plain', 'rich'] }), // on a Long Text field; auto: as the field says (rich-text showsRich)
  p('RowSourceType', 'data', 'enum', LISTS, 'tableQuery', { options: ['tableQuery', 'valueList'] }),
  p('RowSource', 'data', 'rowSource', LISTS, ''),
  p('BoundColumn', 'data', 'number', LISTS, 1, { min: 1, max: 20, integer: true }),
  p('LimitToList', 'data', 'bool', ['comboBox'], false),
  p('DefaultValue', 'data', 'expression', BOUND, ''),
  p('ValidationRule', 'data', 'criteria', BOUND, ''),
  p('ValidationText', 'data', 'text', BOUND, ''),
  p('Enabled', 'data', 'bool', [...BOUND, 'optionButton', 'commandButton', 'subform', 'attachment'], true),
  p('Locked', 'data', 'bool', [...BOUND, 'subform', 'attachment'], false),
  p('OptionValue', 'data', 'number', ['optionButton', 'checkBox', 'toggleButton'], undefined, { integer: true }), // inside an option group
  p('HyperlinkAddress', 'data', 'text', ['label'], ''), // D3: an http:, https: or mailto: address; the label is a link (Form view opens it after asking, a report prints it underlined)
  p('NavigationTargets', 'data', 'textList', ['navigationControl']), // D4: one tab per line, Caption|form:Name (or Caption|report:Name, not shown yet)
  p('SourceObject', 'data', 'objectName', ['subform'], ''),
  p('LinkMasterFields', 'data', 'fieldList', ['subform', 'chart'], ''),   // graphique : formulaires seulement (feuille de propriétés)
  p('LinkChildFields', 'data', 'fieldList', ['subform', 'chart'], ''),
  // A4 additions (only the names the foundation lacked). Left/Top/Height mirror ControlDef/SectionDef fields; Pages has no default (readers use ?? []);
  // PageIndex is deliberately not a descriptor (an internal key of a control placed on a tab page).
  p('RecordSelectors', 'format', 'bool', ['form'], true),
  p('ScrollBars', 'format', 'enum', ['form'], 'both', { options: ['neither', 'horizontal', 'vertical', 'both'] }), // the bars of the form's body in Form view (views.ts scrollStyle)
  // Form window (backlog C6b): how the form's window looks and behaves in overlapping windows, as a pop-up and as a dialog. A form's border style is
  // BorderStyle, as in Access: the form's own descriptor (none, thin, sizable, dialog), beside the controls' one; a lookup by name passes the target.
  p('AutoResize', 'format', 'bool', ['form'], true),
  p('AutoCenter', 'format', 'bool', ['form'], false),
  p('BorderStyle', 'format', 'enum', ['form'], 'sizable', { options: ['none', 'thin', 'sizable', 'dialog'] }),
  p('ControlBox', 'format', 'bool', ['form'], true),
  p('MinMaxButtons', 'format', 'enum', ['form'], 'both', { options: ['none', 'min', 'max', 'both'] }),
  p('CloseButton', 'format', 'bool', ['form'], true),
  p('PopUp', 'other', 'bool', ['form'], false),
  p('Modal', 'other', 'bool', ['form'], false),
  p('Cycle', 'other', 'enum', ['form'], 'allRecords', { options: ['allRecords', 'currentRecord', 'currentPage'] }), // Tab past the Detail's last control: the next record, or back to its first control
  p('Left', 'format', 'twips', [...CONTROL_KINDS]),
  p('Top', 'format', 'twips', [...CONTROL_KINDS]),
  p('Height', 'format', 'twips', [...SECTION_KINDS, ...CONTROL_KINDS]),
  p('PictureType', 'format', 'enum', PICTURED, 'embedded', { options: ['embedded', 'shared', 'linked'] }),
  p('Picture', 'format', 'picture', PICTURED),
  p('PictureTiling', 'format', 'bool', ['form', 'report', 'image'], false),
  p('SizeMode', 'format', 'enum', ['image'], 'zoom', { options: ['clip', 'stretch', 'zoom'] }),
  p('PictureAlignment', 'format', 'enum', ['form', 'report', 'image'], 'center', { options: ['topLeft', 'topRight', 'center', 'bottomLeft', 'bottomRight', 'formCenter'] }),
  p('PictureSizeMode', 'format', 'enum', ['form', 'report'], 'clip', { options: ['clip', 'stretch', 'zoom', 'stretchH', 'stretchV'] }),
  p('LineSlant', 'format', 'bool', ['line'], false),
  p('Pages', 'format', 'textList', ['tabControl']),
  p('Name', 'other', 'text', [...CONTROL_KINDS]),
  p('Tag', 'other', 'text', ['form', 'report', ...SECTION_KINDS, ...CONTROL_KINDS], ''),   // Access's Tag (Remarque): free text the application may read
  p('TabStop', 'other', 'bool', [...INPUTS, 'subform'], true),
  p('EnterKeyBehavior', 'other', 'enum', ['textBox'], 'default', { ...FORM_ONLY, options: ['default', 'newLine'] }), // newLine: Enter makes a new line in the text box, which is then a multi-line one (TextBoxCtl), as Access's New Line In Field
  p('Default', 'other', 'bool', ['commandButton'], false, FORM_ONLY), // Enter clicks it, unless a button or a multi-line text box has the focus (FormRunView formButton)
  p('Cancel', 'other', 'bool', ['commandButton'], false, FORM_ONLY), // Esc clicks it, after giving back the data of the control that has the focus (not the whole record)
  p('TabIndex', 'other', 'number', [...INPUTS, 'subform', 'tabControl'], undefined, { min: 0, integer: true }),
  p('ControlTipText', 'other', 'text', [...CONTROL_KINDS]),
  p('StatusBarText', 'other', 'text', INPUTS),
  // Events (A4: read-only, proprietes.md section 9; B2: the closed list of events.ts, rulings R2); one descriptor per name, targets as in Access.
  // OnCurrent fires in a report's Report view only, which BaseCraft does not have: forms only. OnLoad fires for a report shown in a window
  // (measured in Access: Print Preview and Report view, after On Open and On No Data; not for an export).
  p('OnOpen', 'event', 'event', ['form', 'report']),
  p('OnLoad', 'event', 'event', ['form', 'report']),
  p('OnCurrent', 'event', 'event', ['form']),
  p('OnClose', 'event', 'event', ['form', 'report']),
  p('BeforeInsert', 'event', 'event', ['form']),
  p('AfterInsert', 'event', 'event', ['form']),
  p('BeforeUpdate', 'event', 'event', ['form', ...BOUND, 'optionButton'], undefined, FORM_ONLY),
  p('AfterUpdate', 'event', 'event', ['form', ...BOUND, 'optionButton'], undefined, FORM_ONLY),
  p('OnDirty', 'event', 'event', ['form']),
  p('OnDelete', 'event', 'event', ['form']),
  p('BeforeDelConfirm', 'event', 'event', ['form']),
  p('AfterDelConfirm', 'event', 'event', ['form']),
  p('OnClick', 'event', 'event', ['form', ...CLICKABLE], undefined, FORM_ONLY),
  p('OnDblClick', 'event', 'event', ['form', ...CLICKABLE], undefined, FORM_ONLY),
  p('OnEnter', 'event', 'event', FOCUSABLE, undefined, FORM_ONLY),
  p('OnExit', 'event', 'event', FOCUSABLE, undefined, FORM_ONLY),
  p('OnGotFocus', 'event', 'event', ['form', ...GOT_FOCUS], undefined, FORM_ONLY),
  p('OnLostFocus', 'event', 'event', GOT_FOCUS, undefined, FORM_ONLY),
  p('OnChange', 'event', 'event', ['textBox', 'comboBox', 'tabControl'], undefined, FORM_ONLY),
  p('OnNotInList', 'event', 'event', ['comboBox'], undefined, FORM_ONLY),
  p('OnKeyDown', 'event', 'event', GOT_FOCUS, undefined, FORM_ONLY),
  p('OnNoData', 'event', 'event', ['report']),
  p('OnFormat', 'event', 'event', REPORT_SECTIONS, undefined, { objects: ['report'] }),
  p('OnPrint', 'event', 'event', REPORT_SECTIONS, undefined, { objects: ['report'] }),
  // F4 : le graphique moderne (la spécification vit à plat dans les props du contrôle)
  p('ChartType', 'format', 'enum', ['chart'], 'columnClustered', { options: [...CHART_TYPES] }),
  p('HasTitle', 'format', 'bool', ['chart'], true),
  p('ChartTitle', 'format', 'text', ['chart']), // sans défaut stocké : le défaut est localisé (chart.defaultTitle), lu par readChartFormat
  p('HasLegend', 'format', 'bool', ['chart'], true),
  p('LegendPosition', 'format', 'enum', ['chart'], 'top', { options: ['top', 'bottom', 'left', 'right'] }),
  p('HasAxisTitles', 'format', 'bool', ['chart'], true),
  p('AxisTitleX', 'format', 'text', ['chart'], ''),
  p('AxisTitleY', 'format', 'text', ['chart'], ''),
  p('AxisSecTitle', 'format', 'text', ['chart'], ''),
  // Lignes des captures 12 et 13 : fond et cadre (défauts qui ne changent aucun dessin : fond transparent, bordure transparente), polices, axes.
  p('ChartBackStyle', 'format', 'enum', ['chart'], 'transparent', { options: ['normal', 'transparent'] }),
  p('ChartBackColor', 'format', 'color', ['chart'], 'theme:surface'),
  p('ChartBorderStyle', 'format', 'enum', ['chart'], 'transparent', { options: ['transparent', 'solid', 'dashed', 'dotted'] }),
  p('ChartBorderWidth', 'format', 'number', ['chart'], 0, { min: 0, max: 6, integer: true }), // px ; 0 = filet de 1 px
  p('ChartBorderColor', 'format', 'color', ['chart'], 'theme:border'),
  p('LegendFontColor', 'format', 'color', ['chart'], 'theme:text'),
  p('LegendFontSize', 'format', 'number', ['chart'], 10, { min: 6, max: 72, integer: true }),
  p('TitleFontName', 'format', 'font', ['chart'], '(Body)'),
  p('TitleFontColor', 'format', 'color', ['chart'], 'theme:text'),
  p('TitleFontSize', 'format', 'number', ['chart'], 14, { min: 6, max: 72, integer: true }),
  p('HasSubtitle', 'format', 'bool', ['chart'], false),
  p('Subtitle', 'format', 'text', ['chart'], ''),
  p('SubtitleFontColor', 'format', 'color', ['chart'], 'theme:text'),
  p('SubtitleFontSize', 'format', 'number', ['chart'], 10, { min: 6, max: 72, integer: true }),
  p('AxisXFontColor', 'format', 'color', ['chart'], 'theme:text'),
  p('AxisXFontSize', 'format', 'number', ['chart'], 10, { min: 6, max: 72, integer: true }),
  p('AxisRange', 'format', 'enum', ['chart'], 'auto', { options: ['auto', 'manual'] }),
  p('AxisMin', 'format', 'number', ['chart']),
  p('AxisMax', 'format', 'number', ['chart']),
  p('AxisFormat', 'format', 'text', ['chart'], ''),
  p('AxisUnits', 'format', 'enum', ['chart'], 'none', { options: ['none', 'hundreds', 'thousands', 'millions', 'billions'] }),
  p('AxisFontColor', 'format', 'color', ['chart'], 'theme:text'),
  p('AxisFontSize', 'format', 'number', ['chart'], 10, { min: 6, max: 72, integer: true }),
  p('AxisSecRange', 'format', 'enum', ['chart'], 'auto', { options: ['auto', 'manual'] }),
  p('AxisSecMin', 'format', 'number', ['chart']),
  p('AxisSecMax', 'format', 'number', ['chart']),
  p('AxisSecFormat', 'format', 'text', ['chart'], ''),
  p('AxisSecUnits', 'format', 'enum', ['chart'], 'none', { options: ['none', 'hundreds', 'thousands', 'millions', 'billions'] }),
  p('AxisSecFontColor', 'format', 'color', ['chart'], 'theme:text'),
  p('AxisSecFontSize', 'format', 'number', ['chart'], 10, { min: 6, max: 72, integer: true }),
  p('DoughnutHoleSize', 'format', 'number', ['chart'], 55, { min: 20, max: 90, integer: true }),
  p('BubbleMaxSize', 'format', 'number', ['chart'], 40, { min: 10, max: 100, integer: true }),
  p('WaterfallIncreaseColor', 'format', 'color', ['chart'], 'theme:accent1'),
  p('WaterfallDecreaseColor', 'format', 'color', ['chart'], 'theme:accent2'),
  p('WaterfallTotalColor', 'format', 'color', ['chart'], 'theme:accent3'),
  p('WaterfallShowTotal', 'format', 'bool', ['chart'], true),
  p('ChartSource', 'data', 'chart', ['chart']),
  p('ChartAxis', 'data', 'chart', ['chart']),
  p('ChartDateGroup', 'data', 'enum', ['chart'], 'none', { options: ['none', 'year', 'quarter', 'month', 'day'] }),
  p('ChartLegend', 'data', 'text', ['chart'], ''),
  p('ChartValues', 'data', 'chart', ['chart']),
  p('ChartSeries', 'data', 'chart', ['chart']), // F4b : type, axe secondaire, couleur, nom de chaque série (onglet Mise en forme des paramètres)
];

// L5: what an empty cell shows (size, position, name, Tag, background, gridlines, padding; no margins, no anchors), defaults as a label's.
const CELL_NAMES = /^(Width|Height|Top|Left|Name|Tag|BackStyle|BackColor|Gridline(Style|Width)(Top|Bottom|Left|Right)|GridlineColor|(Top|Bottom|Left|Right)Padding)$/;
for (const d of PROPERTY_CATALOG) if (CELL_NAMES.test(d.name)) d.appliesTo = [...d.appliesTo, 'emptyCell'];   // a new array: LAID_OUT and co. are shared

/** The descriptor of `name` for a target: BorderStyle has one for forms and one for controls. */
export const descriptorFor = (name: string, target: PropertyTarget): PropertyDescriptor | undefined =>
  PROPERTY_CATALOG.find((x) => x.name === name && x.appliesTo.includes(target)) ?? PROPERTY_CATALOG.find((x) => x.name === name);

export const propertiesFor = (target: PropertyTarget): PropertyDescriptor[] => PROPERTY_CATALOG.filter((x) => x.appliesTo.includes(target));

/** The effective value of a property: the stored one, else the most specific default (undefined for a name outside the catalog). */
export function effectiveProp(props: Record<string, unknown>, name: string, target: PropertyTarget, objectKind?: 'form' | 'report'): unknown {
  const d = descriptorFor(name, target);
  if (!d) return undefined;
  return (Object.hasOwn(props, name) ? props[name] : undefined) ?? defaultFor(d, target, objectKind);
}
