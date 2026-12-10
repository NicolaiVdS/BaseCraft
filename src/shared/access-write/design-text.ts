// Export to .accdb, P2: a BaseCraft form or report as the text Access's LoadFromText reads (the reverse of src/shared/access-design.ts).
// Pure module: no database, no file. What Access has no place for comes back as `lines` (the export report), never as a failure.
import { resolveColor } from '../design/colors';
import { EVENTS, readEvent, type EventName } from '../design/events';
import { readConditions, type FormatCondition } from '../design/format-conditions';
import type { ControlDef, ControlKind, DesignDoc, SectionDef, SectionKind } from '../design/model';
import { PROPERTY_CATALOG, defaultFor, descriptorFor, effectiveProp, type PropertyDescriptor, type PropertyTarget } from '../design/properties';
import { quoteAccessText } from '../access-text';
import { isMultiValues } from '../multi-values';
import { FONT_ALIASES, resolveThemeFont } from '../fonts';
import { DEFAULT_THEME, type Theme } from '../design/theme';
import { EVENT_PROCEDURE, procedureName } from '../python/code-behind';
import { accessFormat } from './format';
import { macroRowsText } from './macro-text';
import type { ExportReportLine } from './model';

const CRLF = '\r\n';
const DESC = new Map(PROPERTY_CATALOG.map((d) => [d.name, d]));

/** What the writer needs to know about the rest of the base. */
export interface DesignContext {
  kind: 'form' | 'report';
  /** The design's own name (messages). */
  name: string;
  theme?: Theme;
  /** The kind of object a name is (a subform's source), by folded name; undefined: unknown. */
  objectKind: (name: string) => 'Form' | 'Report' | 'Query' | 'Table' | undefined;
  /** Python function name -> the VBA function it came from (a module converted from Access), undefined: none. */
  vbaFunction: (python: string) => string | undefined;
  /** The VBA code-behind is the original one: `[Event Procedure]` finds its procedures there. Else: stubs are written for the events. */
  codeIsVba: boolean;
  /** The macro (`M` or `M.Sub`) is one of those exported: false adds a line (the event is written all the same). */
  macroExists?: (name: string) => boolean;
  /** The design has code (a Form_X / Report_X module): `[Event Procedure]` is kept; false: the events that name it are dropped. */
  hasCode: boolean;
}
export interface DesignText {
  text: string;
  /** Procedures an `[Event Procedure]` refers to: `Name_Click` with the VBA signature, for the stubs of a code-behind that is not VBA. */
  procedures: { name: string; params: string }[];
  /** Conditional formatting rules by control name (set through the object model after the load). */
  conditions: { control: string; rules: FormatCondition[] }[];
  lines: ExportReportLine[];
}

const SIGNATURE: Record<string, string> = {
  Open: 'Cancel As Integer', BeforeInsert: 'Cancel As Integer', BeforeUpdate: 'Cancel As Integer', Dirty: 'Cancel As Integer', Delete: 'Cancel As Integer',
  BeforeDelConfirm: 'Cancel As Integer, Response As Integer', AfterDelConfirm: 'Status As Integer', DblClick: 'Cancel As Integer', Exit: 'Cancel As Integer',
  NotInList: 'NewData As String, Response As Integer', KeyDown: 'KeyCode As Integer, Shift As Integer', NoData: 'Cancel As Integer',
  Error: 'DataErr As Integer, Response As Integer', Format: 'Cancel As Integer, FormatCount As Integer', Print: 'Cancel As Integer, PrintCount As Integer',
};
const short = (ev: string): string => ev.replace(/^On(?=[A-Z])/, '');

const bgr = (hex: string): number | undefined => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? parseInt(m[1]!, 16) + parseInt(m[2]!, 16) * 256 + parseInt(m[3]!, 16) * 65536 : undefined;
};
const indexOf = (table: readonly string[]) => (v: unknown): number | undefined => { const i = table.indexOf(String(v)); return i < 0 ? undefined : i; };
const ENUM: Record<string, (v: unknown) => number | undefined> = {
  BackStyle: indexOf(['transparent', 'normal']), SpecialEffect: indexOf(['flat', 'raised', 'sunken', 'etched', 'shadowed', 'chiseled']),
  FontWeight: (v) => (v === 'bold' ? 700 : 400), TextAlign: indexOf(['general', 'left', 'center', 'right']), DefaultView: indexOf(['single', 'continuous', 'datasheet']),
  SizeMode: indexOf(['clip', 'stretch', '', 'zoom']), MinMaxButtons: indexOf(['none', 'min', 'max', 'both']), PictureAlignment: indexOf(['topLeft', 'topRight', 'center', 'bottomLeft', 'bottomRight', 'formCenter']),
  ForceNewPage: indexOf(['none', 'before', 'after', 'beforeAndAfter']), NewRowOrCol: indexOf(['none', 'before', 'after', 'beforeAndAfter']), RunningSum: indexOf(['no', 'overGroup', 'overAll']),
  PageHeader: indexOf(['allPages', 'notWithReportHeader', 'notWithReportFooter', 'notWithBoth']), PageFooter: indexOf(['allPages', 'notWithReportHeader', 'notWithReportFooter', 'notWithBoth']),
  GrpKeepTogether: indexOf(['perColumn', 'perPage']), HorizontalAnchor: indexOf(['left', 'right', 'both']), VerticalAnchor: indexOf(['top', 'bottom', 'both']),
  ShowDatePicker: indexOf(['never', 'forDates']), DecimalPlaces: (v) => (v === 'auto' ? 255 : Number.isInteger(Number(v)) ? Number(v) : undefined),
  Shape: (v) => (v === 'rectangle' ? 0 : 1), TextFormat: (v) => (v === 'rich' ? 1 : v === 'plain' ? 0 : undefined),
  ScrollBars: indexOf(['neither', 'horizontal', 'vertical', 'both']), EnterKeyBehavior: indexOf(['default', 'newLine']),
  PictureSizeMode: indexOf(['clip', 'stretch', '', 'zoom', 'stretchH', 'stretchV']), Cycle: indexOf(['allRecords', 'currentRecord', 'currentPage']),
  ColumnOrder: (v) => (typeof v === 'number' && v >= 1 ? v - 1 : undefined),
  PictureType: () => undefined,
};
const GRIDLINE = (v: unknown): number | undefined => (v === 'transparent' ? 0 : v === 'solid' ? 1 : v === 'dashed' ? 2 : v === 'dotted' ? 4 : undefined);
const FORM_BORDER = indexOf(['none', 'thin', 'sizable', 'dialog']);
const ROW_SOURCE_TYPE = (v: unknown): string | undefined => (v === 'valueList' ? 'Value List' : v === 'tableQuery' ? 'Table/Query' : undefined);
/** Written whatever the document stores: BaseCraft's defaults follow its theme, Access's do not. */
const EXPLICIT = ['BackStyle', 'BackColor', 'BorderStyle', 'BorderColor', 'BorderWidth', 'ForeColor', 'FontName', 'FontSize', 'FontWeight', 'FontItalic', 'FontUnderline', 'TextAlign'];
/** Catalogue names that are not written as a plain property (the document's structure, internal keys, pictures, charts). */
const SKIPPED = new Set(['Name', 'Left', 'Top', 'Height', 'Pages', 'RecordSource', 'Picture', 'PictureType', 'NavigationTargets', 'GridX', 'GridY']);
/** Properties Access's LoadFromText refuses for a control type (measured against Access 16: one case per property and type, 1,400 loads). */
const REFUSED: Partial<Record<string, string[]>> = {
  '*': ['TabIndex'], form: ['MinMaxButtons'], optionGroup: ['Caption'], tabControl: ['Caption', 'ControlTipText'],
  listBox: ['BackStyle', 'TopMargin', 'BottomMargin', 'LeftMargin', 'RightMargin'], commandButton: ['SpecialEffect'],
  subform: ['BackStyle', 'BackColor', 'ControlTipText'], line: ['ControlTipText'], rectangle: ['ControlTipText'], pageBreak: ['ControlTipText'], toggleButton: ['BackStyle'],
};
const KIND_NAME: Record<ControlKind, string | undefined> = {
  label: 'Label', textBox: 'TextBox', checkBox: 'CheckBox', optionGroup: 'OptionGroup', optionButton: 'OptionButton', comboBox: 'ComboBox', listBox: 'ListBox',
  commandButton: 'CommandButton', subform: 'Subform', image: 'Image', line: 'Line', rectangle: 'Rectangle', pageBreak: 'PageBreak', tabControl: 'Tab',
  toggleButton: 'ToggleButton', attachment: 'Attachment', navigationControl: undefined, chart: undefined,
};
const FORM_SECTIONS: Partial<Record<SectionKind, { block: string; name: string }>> = {
  formHeader: { block: 'FormHeader', name: 'FormHeader' }, detail: { block: 'Section', name: 'Detail' }, formFooter: { block: 'FormFooter', name: 'FormFooter' },
};
const REPORT_SECTIONS: Record<SectionKind, { block: string; name: string }> = {
  reportHeader: { block: 'FormHeader', name: 'ReportHeader' }, pageHeader: { block: 'PageHeader', name: 'PageHeaderSection' }, groupHeader: { block: 'BreakHeader', name: 'GroupHeader' },
  detail: { block: 'Section', name: 'Detail' }, groupFooter: { block: 'BreakFooter', name: 'GroupFooter' }, pageFooter: { block: 'PageFooter', name: 'PageFooterSection' },
  reportFooter: { block: 'FormFooter', name: 'ReportFooter' }, formHeader: { block: 'FormHeader', name: 'FormHeader' }, formFooter: { block: 'FormFooter', name: 'FormFooter' },
};

type Prop = [string, string]; // [name, text of the value after `=`]
const str = (s: string): string => {   // long texts continue on lines of their own, as Access writes them
  if (s.length <= 240) return quoteAccessText(s);
  const parts: string[] = [];
  for (let i = 0; i < s.length;) { let j = Math.min(s.length, i + 240); if (j < s.length && /[\ud800-\udbff]/.test(s[j - 1]!)) j++; parts.push(quoteAccessText(s.slice(i, j))); i = j; }
  return parts.join(`${CRLF}`);
};
const hexLines = (bytes: Uint8Array, pad: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 32) out.push(`${pad}0x${Array.from(bytes.subarray(i, i + 32), (b) => b.toString(16).padStart(2, '0')).join('')}${i + 32 < bytes.length ? ' ,' : ''}`);
  return out;
};
const dataUrlBytes = (u: unknown): Uint8Array | null => {
  const m = typeof u === 'string' ? /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i.exec(u) : null;
  return m ? Uint8Array.from(atob(m[1]!), (ch) => ch.charCodeAt(0)) : null;
};

class Writer {
  procedures: { name: string; params: string }[] = [];
  conditions: { control: string; rules: FormatCondition[] }[] = [];
  lines: ExportReportLine[] = [];
  private reported = new Set<string>();
  constructor(readonly c: DesignContext, readonly doc: DesignDoc) {}
  get theme(): Theme { return this.c.theme ?? DEFAULT_THEME; }
  report(l: ExportReportLine): void { const k = JSON.stringify(l); if (!this.reported.has(k)) { this.reported.add(k); this.lines.push(l); } }
  color(v: unknown, fallback?: string): number | undefined {
    const hex = resolveColor(v, 'light', (fallback ?? 'transparent') as never, this.theme);
    return bgr(hex);
  }

  /** The properties of one object (form, report, section or control): `props` as stored, `own` = the document's, completed by the explicit ones. */
  props(target: PropertyTarget, props: Record<string, unknown>, who: string, owner: string): Prop[] {
    const out: Prop[] = [];
    const objectKind = this.c.kind;
    for (const d of PROPERTY_CATALOG) {
      if ((REFUSED['*']!.includes(d.name) || REFUSED[target]?.includes(d.name)) && Object.hasOwn(props, d.name) && props[d.name] !== undefined && d.appliesTo.includes(target)) this.report({ code: 'designPropertyNotCarried', object: this.c.name, part: d.name, reason: d.name === 'TabIndex' ? 'tabOrder' : 'notHere' });
      if (REFUSED['*']!.includes(d.name) || REFUSED[target]?.includes(d.name) || !d.appliesTo.includes(target) || (d.objects && !d.objects.includes(objectKind)) || SKIPPED.has(d.name) || d.editor === 'chart' || d.editor === 'multiValues') continue;
      if (descriptorFor(d.name, target) !== d) continue;   // BorderStyle has two descriptors: the one of this target
      if (d.editor === 'event') { this.event(d.name as EventName, props[d.name], owner, who, out); continue; }
      const own = Object.hasOwn(props, d.name) && props[d.name] !== undefined;
      if (!own && !(EXPLICIT.includes(d.name) && d.default !== undefined)) continue;
      if (d.name === 'Width' && target !== 'form' && target !== 'report') continue;
      const v = own ? props[d.name] : effectiveProp(props, d.name, target, objectKind);
      this.one(d, target, v, out);
    }
    return out;
  }

  private one(d: PropertyDescriptor, target: PropertyTarget, v: unknown, out: Prop[]): void {
    const n = d.name;
    const num = (x: number | undefined, to = n): void => { if (x !== undefined) out.push([to, String(x)]); };
    if (n === 'BorderStyle' && target !== 'form') {
      if (v === 'transparent') { num(0, 'OldBorderStyle'); return; }
      num(1, 'OldBorderStyle'); num(v === 'dashed' ? 1 : v === 'dotted' ? 3 : 0, 'BorderLineStyle');
      return;
    }
    if (n === 'BorderStyle') { num(FORM_BORDER(v)); return; }
    if (n === 'Format' && typeof v === 'string') { if (v !== '') out.push([n, str(accessFormat(v))]); return; }
    if (n === 'FontName') { out.push([n, str(accessFont(resolveThemeFont(String(v), this.theme)))]); return; }
    if (n === 'RowSourceType') { const t = ROW_SOURCE_TYPE(v); if (t) out.push([n, str(t)]); return; }
    if (n === 'SourceObject') { if (typeof v === 'string' && v) { const k = this.c.objectKind(v.toLowerCase()); out.push([n, str(k ? `${k}.${v}` : v)]); } return; }
    if (n.startsWith('GridlineStyle')) { num(GRIDLINE(v)); return; }
    if (n === 'AlternateBackColor' && v === undefined) return;
    if (ENUM[n]) { num(ENUM[n]!(v)); return; }
    if (n === 'Shape') return;
    switch (d.editor) {
      case 'bool': {   // Access writes a Yes/No property only when it differs from its default: `NotDefault` for a default of No, `=0` for a default of Yes (`=0` on a default of No reads as set)
        const dflt = defaultFor(d, target, this.c.kind) === true;
        if (Boolean(v) !== dflt) out.push([n, dflt ? '0' : ' NotDefault']);
        return;
      }
      case 'twips': case 'number': if (typeof v === 'number' && Number.isFinite(v)) out.push([n, String(Math.round(v))]); return;
      case 'color': { const c = this.color(v); if (c !== undefined) out.push([n, String(c)]); return; }
      case 'enum': this.report({ code: 'designPropertyNotCarried', object: this.c.name, part: n, reason: 'unmapped' }); return;   // an enumeration without a table: not known to Access
      case 'picture': case 'recordSource': case 'chart': case 'multiValues': case 'textList': case 'event': return;
      case 'expression': case 'criteria': if (typeof v === 'string' && v !== '') out.push([n, str(v)]); return;
      default: if (typeof v === 'string') out.push([n, str(v)]); else if (typeof v === 'number') out.push([n, String(v)]);
    }
  }

  /** An event property: a macro name, `[Event Procedure]`, an embedded macro (its block follows) or nothing. */
  private event(ev: EventName, v: unknown, owner: string, who: string, out: Prop[]): void {
    const b = readEvent(v);
    if (b.kind === 'none') return;
    const dropped = (reason: string, written = false): void => this.report({ code: written ? 'eventMacroMissing' : 'eventNotCarried', object: this.c.name, part: `${who}.${ev}`, reason });
    switch (b.kind) {
      case 'macro':
        if (this.c.macroExists && !this.c.macroExists(b.name.split('.')[0]!)) dropped('noMacro', true);
        out.push([ev, str(b.name)]);
        return;
      case 'procedure':
        if (!this.c.hasCode) { dropped('noCode'); return; }
        out.push([ev, str(EVENT_PROCEDURE)]);
        if (!this.c.codeIsVba) this.procedures.push({ name: vbaName(procedureName(this.c.kind, ev, owner)), params: SIGNATURE[short(ev)] ?? '' });
        return;
      case 'embedded': {
        const rows = macroRowsText(b.def, this.c.vbaFunction, `${this.c.kind}:${this.c.name}:${who}.${ev}`);
        out.push([ev, str('[Embedded Macro]')]);
        out.push([`${ev}EmMacro`, `Begin${CRLF}${rows.text.split(CRLF).filter((l) => l !== '').map((l) => `        ${l}`).join(CRLF)}${CRLF}    End`]);
        for (const l of rows.lines) this.report({ code: 'embeddedActionNotCarried', object: this.c.name, part: l.part, event: `${who}.${ev}` });
        return;
      }
      case 'python': {
        const f = this.c.vbaFunction(b.name);
        if (!f) { dropped('python'); return; }
        out.push([ev, str(b.text.replace(new RegExp(`^=\\s*${b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `=${f}`))]);
        return;
      }
      default: dropped('expression');
    }
  }
}

/** BaseCraft's bundled fonts stand for the Windows fonts they match (Carlito for Calibri...); Inter has no twin: Segoe UI. */
const accessFont = (name: string): string => (name === 'Inter' ? 'Segoe UI' : Object.entries(FONT_ALIASES).find(([, embedded]) => embedded === name)?.[0] ?? name);
/** A VBA procedure name starts with a letter: a control named `1st` gets an `x` in front (its event is then not bound: the stub is only a place to write the code). */
const vbaName = (n: string): string => (n !== '' && n[0]!.toLowerCase() !== n[0]!.toUpperCase() ? n : `x${n}`);
const pad = (n: number): string => ' '.repeat(n);
const emit = (out: string[], depth: number, p: Prop[]): void => {
  for (const [k, v] of p) out.push(`${pad(depth * 4)}${k} =${v}`.replace(/^(\s*[^=]+) =(Begin\r\n)/, '$1 = $2'));
};

function control(w: Writer, k: ControlDef, depth: number, out: string[]): void {
  const type = KIND_NAME[k.kind];
  if (!type) { w.report({ code: 'controlNotCarried', object: w.c.name, part: k.name, reason: k.kind }); return; }
  const target: PropertyTarget = k.kind;
  const p: Prop[] = [['Left', String(k.left)], ['Top', String(k.top)], ['Width', String(k.width)], ['Height', String(k.height)], ['Name', str(k.name)]];
  const props = k.props;
  if (k.kind === 'commandButton') p.push(['UseTheme', '0']);
  p.push(...w.props(target, props, k.name, k.name));
  const fc = readConditions(props.FormatConditions);
  if (fc.length && (k.kind === 'textBox' || k.kind === 'comboBox')) w.conditions.push({ control: k.name, rules: fc });
  else if (fc.length) w.report({ code: 'designPropertyNotCarried', object: w.c.name, part: 'FormatConditions', reason: 'notHere' });
  if (isMultiValues(props.MultiValues)) w.report({ code: 'multiValuesNotCarried', object: w.c.name, part: k.name, reason: props.MultiValues.table });   // Access gets an unbound combo box: its values stay in their table
  if (props.Picture && k.kind !== 'image') w.report({ code: 'designPropertyNotCarried', object: w.c.name, part: 'Picture', reason: 'notHere' });
  out.push(`${pad(depth * 4)}Begin ${type}`);
  emit(out, depth + 1, p);
  const bytes = k.kind === 'image' ? dataUrlBytes(props.Picture) : null;
  if (bytes) { out.push(`${pad((depth + 1) * 4)}PictureType =0`, `${pad((depth + 1) * 4)}ImageData = Begin`, ...hexLines(bytes, pad((depth + 2) * 4)), `${pad((depth + 1) * 4)}End`); }
  else if (k.kind === 'image' && props.Picture) w.report({ code: 'controlNotCarried', object: w.c.name, part: k.name, reason: 'picture' });
  if (k.kind === 'tabControl') {
    const pages = Array.isArray(props.Pages) ? props.Pages.map(String) : [];
    const look = Array.isArray(props.PageProps) ? props.PageProps as Record<string, unknown>[] : [];
    const lost = (k.children ?? []).filter((x) => (Number(x.props.PageIndex) || 0) >= pages.length);
    for (const c of lost) w.report({ code: 'controlNotCarried', object: w.c.name, part: c.name, reason: 'tabPage' });
    if (pages.length) {
      out.push(`${pad((depth + 1) * 4)}Begin`);
      pages.forEach((cap, i) => {
        out.push(`${pad((depth + 2) * 4)}Begin Page`, `${pad((depth + 3) * 4)}Caption =${str(cap)}`, `${pad((depth + 3) * 4)}Name =${str(typeof look[i]?.Name === 'string' ? look[i]!.Name as string : `${k.name}_Page${i + 1}`)}`);
        if (look[i]?.Visible === false) out.push(`${pad((depth + 3) * 4)}Visible =0`);
        if (look[i]?.Enabled === false) out.push(`${pad((depth + 3) * 4)}Enabled =0`);
        for (const key of ['ControlTipText', 'StatusBarText']) if (typeof look[i]?.[key] === 'string' && look[i]![key]) out.push(`${pad((depth + 3) * 4)}${key} =${str(look[i]![key] as string)}`);
        const body: string[] = [];
        for (const c of (k.children ?? []).filter((x) => (Number(x.props.PageIndex) || 0) === i)) control(w, c, depth + 4, body);
        if (body.length) out.push(`${pad((depth + 3) * 4)}Begin`, ...body, `${pad((depth + 3) * 4)}End`);
        out.push(`${pad((depth + 2) * 4)}End`);
      });
      out.push(`${pad((depth + 1) * 4)}End`);
    }
  } else if (k.children?.length) {
    const body: string[] = [];
    for (const c of k.children) control(w, c, depth + 2, body);
    if (body.length) out.push(`${pad((depth + 1) * 4)}Begin`, ...body, `${pad((depth + 1) * 4)}End`);
  }
  out.push(`${pad(depth * 4)}End`);
}

const ORDER: SectionKind[] = ['formHeader', 'reportHeader', 'pageHeader', 'groupHeader', 'detail', 'groupFooter', 'pageFooter', 'formFooter', 'reportFooter'];
function ordered(sections: SectionDef[]): SectionDef[] {
  const rank = (s: SectionDef): number => {
    const r = ORDER.indexOf(s.kind) * 100;
    const lv = s.groupLevel ?? 0;
    return s.kind === 'groupFooter' ? r + (99 - lv) : r + lv;   // headers outermost first, footers innermost first
  };
  return sections.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
}

/** The text of a form or report, in Access's SaveAsText format (UTF-16 file: the caller encodes), CRLF lines. */
export function designToAccessText(doc: DesignDoc, c: DesignContext, recordSource: string | null, code: string | null): DesignText {
  const w = new Writer(c, doc);
  const root: PropertyTarget = c.kind;
  const out: string[] = ['Version =21', 'VersionRequired =20', `Begin ${c.kind === 'form' ? 'Form' : 'Report'}`];
  const rootProps = w.props(root, doc.props, c.kind === 'form' ? 'Form' : 'Report', c.kind === 'form' ? 'Form' : 'Report');
  if (recordSource) rootProps.unshift(['RecordSource', str(recordSource)]);
  const pic = dataUrlBytes(doc.props.Picture);
  emit(out, 1, rootProps);
  if (pic) out.push('    PictureType =0', '    ImageData = Begin', ...hexLines(pic, '        '), '    End');
  out.push('    Begin');
  if (c.kind === 'report' && Array.isArray(doc.props.grouping)) {
    for (const g of doc.props.grouping as { expression: string; order: string; header: boolean; footer: boolean; keepTogether: string }[]) {
      // a Yes/No is written as `NotDefault` or not at all (`=0` reads as set)
      out.push('        Begin BreakLevel', `            ControlSource =${str(g.expression)}`, ...(g.order === 'desc' ? ['            SortOrder = NotDefault'] : []), ...(g.header ? ['            GroupHeader = NotDefault'] : []),
        ...(g.footer ? ['            GroupFooter = NotDefault'] : []), ...(g.keepTogether === 'wholeGroup' ? ['            KeepTogether =1'] : g.keepTogether === 'withFirstDetail' ? ['            KeepTogether =2'] : []), '        End');
    }
  }
  for (const s of ordered(doc.sections)) {
    const def = c.kind === 'form' ? FORM_SECTIONS[s.kind] : REPORT_SECTIONS[s.kind];
    if (!def) { w.report({ code: 'controlNotCarried', object: c.name, part: s.kind, reason: 'section' }); continue; }
    const name = s.groupLevel !== undefined && (s.kind === 'groupHeader' || s.kind === 'groupFooter') ? `${def.name}${s.groupLevel}` : def.name;
    out.push(`        Begin ${def.block}`);
    emit(out, 3, [['Height', String(s.height)], ['Name', str(name)], ...w.props(s.kind, s.props, name, name)]);
    const body: string[] = [];
    for (const k of s.controls) control(w, k, 4, body);
    if (body.length) out.push('            Begin', ...body, '            End');   // an empty Begin/End is refused by Access
    out.push('        End');
  }
  out.push('    End', 'End');
  if (code !== null) out.push(c.kind === 'form' ? 'CodeBehindForm' : 'CodeBehindReport', code);
  const layouts = Array.isArray(doc.props.Layouts) ? doc.props.Layouts.length : 0;
  if (layouts) w.report({ code: 'layoutNotCarried', object: c.name, n: layouts });
  return { text: out.join(CRLF) + CRLF, procedures: w.procedures, conditions: w.conditions, lines: w.lines };
}
