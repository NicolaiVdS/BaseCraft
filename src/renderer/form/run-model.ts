// Formulaire en mode Exécution (module pur) : ordre de tabulation, erreurs par contrôle, style d'un contrôle, état modifiable,
// option choisie d'un groupe d'options.
import type { CSSProperties } from 'react';
import type { SqlValue } from '../../shared/coerce';
import { colorCss, isColorValue, type ColorValue } from '../../shared/design/colors';
import type { FormatCondition } from '../../shared/design/format-conditions';
import type { Mode, Theme } from '../../shared/design/theme';
import { flattenControls, type ControlDef, type ControlKind, type DesignDoc, type SectionDef } from '../../shared/design/model';
import { ownLabel } from '../../shared/design/layout';
import { defaultFor, effectiveProp, PROPERTY_CATALOG } from '../../shared/design/properties';
import { sameName } from '../../shared/field-types';
import { cssFamily, genericOf, isThemeFontRef, resolveFont } from '../../shared/fonts';
import type { SourceField, SourceInfo } from '../../shared/record-source';
import { twipsToPx } from '../designer/units';
import type { CalcResult } from './calc';
import { boundField, isUnbound } from './control-values';
import { TAB_KINDS } from '../designer/field-controls';
import { writableField, type RecordError, type RecordSnapshot } from './record-controller';

export const prop = (c: ControlDef, name: string): unknown => effectiveProp(c.props, name, c.kind, 'form');
const desc = (name: string) => PROPERTY_CATALOG.find((d) => d.name === name)!;
export const applies = (c: ControlDef, name: string): boolean => desc(name).appliesTo.includes(c.kind);
/** Le thème et le mode avec lesquels une couleur ou une police de thème se résout (absent : le thème intégré, clair). */
export type ThemeCtx = { theme: Theme; mode: Mode };
export const color = (c: ControlDef, name: string, ctx?: ThemeCtx): string =>
  colorCss(prop(c, name), (defaultFor(desc(name), c.kind, 'form') ?? 'transparent') as ColorValue | 'transparent', ctx);

/** La liste `font-family` d'une référence `(Headings)` / `(Body)` : la police embarquée du thème sous son nom « BC … » (voir
 *  DocThemeProvider), puis son nom ; null pour tout autre nom (même rendu qu'avant), et pour Inter (la police de l'application). */
export function themedFamily(name: string, f: { family: string }, generic: string): string | null {
  return isThemeFontRef(name) && f.family !== 'Inter' ? `"${cssFamily(f.family)}", "${f.family}", ${generic}` : null;
}

const pageOf = (c: ControlDef): number => (typeof c.props.PageIndex === 'number' ? c.props.PageIndex : 0);
const stops = (c: ControlDef): boolean => (TAB_KINDS.includes(c.kind) || c.kind === 'tabControl')
  && prop(c, 'TabStop') !== false && prop(c, 'Visible') !== false && prop(c, 'Enabled') !== false;

/** Access (measured): the form itself holds the focus, and raises its On Got Focus, only when none of its controls can take it (none
 *  that is shown and enabled). */
export const formHoldsFocus = (doc: DesignDoc): boolean => !doc.sections.some((s) => flattenControls(s.controls).some((c) =>
  (TAB_KINDS.includes(c.kind) || c.kind === 'tabControl') && prop(c, 'Visible') !== false && prop(c, 'Enabled') !== false));

/** The section's controls that Tab stops on, in tab order (TabIndex, then document order): input controls without Tab Stop,
 *  Visible or Enabled false, and tab controls; a tab control is its strip, then the controls of its page shown (`pages`: the
 *  page shown of each tab control, the first by default), in their own tab order. */
export function tabSequence(section: SectionDef, pages: Record<string, number> = {}): string[] {
  const key = (c: ControlDef) => (typeof c.props.TabIndex === 'number' ? c.props.TabIndex : Number.MAX_SAFE_INTEGER);
  const ordered = (list: ControlDef[]): string[] => list.map((c, i) => ({ c, i })).filter((x) => stops(x.c)).sort((a, b) => key(a.c) - key(b.c) || a.i - b.i)
    .flatMap(({ c }) => (c.kind === 'tabControl' ? [c.name, ...ordered((c.children ?? []).filter((k) => pageOf(k) === (pages[c.name] ?? 0)))] : [c.name]));
  return ordered(section.controls);
}

/** The labels a layout detached from their control, in the same section (Stacked), by label name -> control name: each stays linked
 *  to its control (its accessible name, a click focuses it) and is hidden with it. Tabular header labels sit in another section. */
export function layoutLabels(doc: DesignDoc): Record<string, string> {   // fromEntries: own keys only, even for a label named __proto__
  return Object.fromEntries(doc.sections.flatMap((s) => s.controls.flatMap((c) => { const l = ownLabel(doc, c.name); return l ? [[l.name, c.name]] : []; })));
}

/** Each error under the first control bound to its field (never an unbound control of that name: its own errors are the
 *  form's, not the record's); orphan: a field no control shows, for the form's message bar. */
export function errorsByControl(errs: RecordError[], doc: DesignDoc, info: SourceInfo): { byControl: Record<string, RecordError>; orphan: RecordError[] } {
  const all = doc.sections.flatMap((s) => flattenControls(s.controls));
  const byControl: Record<string, RecordError> = {};
  const orphan: RecordError[] = [];
  for (const e of errs) {
    const c = all.find((x) => { const f = boundField(x, info); return !!f && sameName(f.name, e.field); });
    if (!c) orphan.push(e);
    else byControl[c.name] ??= e;
  }
  return { byControl, orphan };
}

/** The look of the conditional format that holds for this record (calc.ts stores it in the results under `cf:<control>`), if any.
 *  `base`: the control's own look. A « field has focus » rule that wins while the control has the focus (`cff:<control>`) is carried as CSS
 *  variables over `base`, which form.css puts on under :focus-within. */
export function conditionStyle(c: ControlDef, results: Record<string, CalcResult>, base: CSSProperties = {}): CSSProperties {
  const look = (f: FormatCondition): CSSProperties => ({ ...(f.bold ? { fontWeight: 700 } : {}), ...(f.italic ? { fontStyle: 'italic' } : {}), ...(f.underline ? { textDecoration: 'underline' } : {}),
    ...(f.fore ? { color: colorCss(f.fore) } : {}), ...(f.back ? { background: colorCss(f.back) } : {}) });
  const r = results[`cf:${c.name}`], rf = results[`cff:${c.name}`];
  const own = r?.ok ? look(JSON.parse(r.text) as FormatCondition) : {};
  if (!rf?.ok) return own;
  const on = { ...base, ...look(JSON.parse(rf.text) as FormatCondition) };   // the focus look replaces the other rule's, not adds to it
  return { ...own, '--cff-color': on.color ?? 'inherit', '--cff-background': on.background ?? on.backgroundColor ?? 'transparent', '--cff-weight': on.fontWeight ?? 'normal', '--cff-style': on.fontStyle ?? 'normal',
    '--cff-decoration': on.textDecoration ?? 'none' } as CSSProperties;
}

/** Position (twips -> px), the look (controlLook) and alignment, every value read through effectiveProp. */
export function controlStyle(c: ControlDef, ctx?: ThemeCtx): CSSProperties {
  const st: CSSProperties = { position: 'absolute', left: twipsToPx(c.left), top: twipsToPx(c.top), width: twipsToPx(c.width), height: twipsToPx(c.height), boxSizing: 'border-box',
    ...controlLook(c, ctx) };
  if (applies(c, 'TextAlign')) {
    const a = String(prop(c, 'TextAlign'));
    if (a === 'left' || a === 'center' || a === 'right') st.textAlign = a;
  }
  return st;
}

/** A label's HyperlinkAddress (D3), trimmed; '' for any other control or a label without one. */
export const linkAddress = (c: ControlDef): string => {
  if (c.kind !== 'label') return '';
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return s(c.props.HyperlinkAddress) || s(c.props.HyperlinkSubAddress);   // an object of the base is a Sub Address alone
};
/** A hyperlink label is drawn as a link, whatever its fore colour: accent, underlined. */
export const LINK_LOOK: CSSProperties = { color: 'var(--bc-accent)', textDecoration: 'underline' };

/** Special Effect replaces the border: the 3D ones as CSS borders, shadowed as a line with an offset shadow. */
const EFFECT_BORDER: Record<string, CSSProperties> = {
  raised: { borderStyle: 'outset' }, sunken: { borderStyle: 'inset' }, etched: { borderStyle: 'groove' }, chiseled: { borderStyle: 'ridge' },
  shadowed: { borderStyle: 'solid', boxShadow: '2px 2px 0 #808080' },
};
/** Colours, border and font: the same in Form view and in the Design view's preview (form-host). */
export function controlLook(c: ControlDef, ctx?: ThemeCtx): CSSProperties {
  const st: CSSProperties = {};
  if (c.kind === 'tabControl' && c.props.BackColor !== undefined) st.background = color(c, 'BackColor', ctx);   // the tab control's own colour, when it has one
  if (applies(c, 'BackStyle')) st.background = prop(c, 'BackStyle') === 'transparent' ? 'transparent' : color(c, 'BackColor', ctx);
  if (applies(c, 'BorderStyle') && c.kind !== 'line') {   // a line draws its own stroke
    const b = String(prop(c, 'BorderStyle'));
    if (b === 'transparent') st.borderStyle = 'none';
    else Object.assign(st, { borderStyle: b, borderWidth: Math.max(1, Number(prop(c, 'BorderWidth')) || 0), borderColor: color(c, 'BorderColor', ctx) });   // 0: a hairline (A5)
  }
  if (applies(c, 'SpecialEffect')) { const fx = EFFECT_BORDER[String(prop(c, 'SpecialEffect'))]; if (fx) Object.assign(st, fx, fx.borderStyle === 'solid' ? { borderWidth: 1, borderColor: '#000000' } : { borderWidth: 2, borderColor: '#808080' }); }
  if (applies(c, 'Shape') && prop(c, 'Shape') === 'rectangle') st.borderRadius = 0;
  if (applies(c, 'FontName')) {
    const name = String(prop(c, 'FontName') || 'Inter');
    const f = resolveFont(name, ctx?.theme);
    const generic = genericOf(f.family);
    Object.assign(st, {
      fontFamily: themedFamily(name, f, generic) ?? (f.family === 'Inter' ? '"Inter Variable", "Inter", sans-serif' : `"${f.family}", ${generic}`),   // the app's Inter (L9)
      fontSize: (Number(prop(c, 'FontSize')) || 10) * 4 / 3, color: color(c, 'ForeColor', ctx),
      fontWeight: prop(c, 'FontWeight') === 'bold' ? 700 : 400, fontStyle: prop(c, 'FontItalic') === true ? 'italic' : 'normal',
      textDecoration: prop(c, 'FontUnderline') === true ? 'underline' : 'none',
    });
  }
  Object.assign(st, buttonLooks(c, st, ctx));
  // Control Margins: the text inset, only on the text-bearing kinds; added to the stylesheet's own inset (--bc-ix/--bc-iy, 0 in print); a side at 0 adds nothing
  return Object.assign(st, marginInset(c));
}

/** The CSS variable a button with colours of its own under the pointer carries (CommandButtonCtl then takes the class `frun-looks`). */
export const HOVER_VAR = '--bc-hover-back';
/** A command button's colours under the pointer and held down, as the CSS variables form.css reads; none when it sets none of
 *  the four. Each one falls back: Hover on the button's own colour, Pressed on Hover. A transparent face (Back Style) stays so. */
function buttonLooks(c: ControlDef, look: CSSProperties, ctx?: ThemeCtx): CSSProperties {
  if (!applies(c, 'HoverColor')) return {};
  const own = (n: string) => (isColorValue(c.props[n]) ? color(c, n, ctx) : undefined);
  const hover = own('HoverColor'), pressed = own('PressedColor'), hoverFore = own('HoverForeColor'), pressedFore = own('PressedForeColor');
  if (!hover && !pressed && !hoverFore && !pressedFore) return {};
  const back = String(look.background), fore = String(look.color), flat = back === 'transparent';
  const hb = flat ? back : hover ?? back, hf = hoverFore ?? fore;
  return { [HOVER_VAR]: hb, '--bc-hover-fore': hf, '--bc-pressed-back': flat ? back : pressed ?? hb, '--bc-pressed-fore': pressedFore ?? hf } as CSSProperties;
}

/** Control Margins as CSS padding (the text inset; the box keeps its size). */
export function marginInset(c: ControlDef): CSSProperties {
  const st: CSSProperties = {};
  if (MARGIN_KINDS.includes(c.kind)) {
    for (const [side, key] of SIDE_KEYS) { const m = Number(prop(c, `${side}Margin`)) || 0; if (m > 0) st[key] = `calc(var(${side === 'Top' || side === 'Bottom' ? '--bc-iy' : '--bc-ix'}, 0px) + ${twipsToPx(m)}px)`; }
  }
  return st;
}

const MARGIN_KINDS: ControlKind[] = ['label', 'textBox', 'comboBox', 'listBox'];
const SIDE_KEYS = [['Top', 'paddingTop'], ['Bottom', 'paddingBottom'], ['Left', 'paddingLeft'], ['Right', 'paddingRight']] as const;

/** The gridline overlay of a control, null when its four sides are transparent: an absolutely positioned box at the cell rectangle
 *  (the control grown by its own padding), positioned relative to `origin` (the section's corner by default), drawn as a sibling of
 *  the control so its size and text do not change. ponytail: a cell padded less than its column's maximum draws its lines at its own padding. */
export function gridlineStyle(c: ControlDef, origin: { left: number; top: number } = { left: 0, top: 0 }, ctx?: ThemeCtx): CSSProperties | null {
  if (!applies(c, 'GridlineColor')) return null;
  const pad = (side: string) => Number(prop(c, `${side}Padding`)) || 0;
  const st: CSSProperties = {};
  let any = false;
  for (const [side] of SIDE_KEYS) {
    const style = String(prop(c, `GridlineStyle${side}`));
    if (style === 'transparent') continue;
    any = true;
    (st as Record<string, string>)[`border${side}`] = `${Math.max(1, Number(prop(c, `GridlineWidth${side}`)) || 0)}px ${style} ${color(c, 'GridlineColor', ctx)}`;
  }
  if (!any) return null;
  const [t, b, l, r] = [pad('Top'), pad('Bottom'), pad('Left'), pad('Right')];
  return { ...st, position: 'absolute', boxSizing: 'border-box', pointerEvents: 'none', left: twipsToPx(c.left - l - origin.left), top: twipsToPx(c.top - t - origin.top),
    width: twipsToPx(c.width + l + r), height: twipsToPx(c.height + t + b) };
}

/** Enabled false: disabled. An unbound input is read-only only when Locked. Otherwise read-only: Locked, a record that cannot be edited now (busy, rights), an AutoNumber, a calculated or
 *  unbound control (no field), a field the form cannot write (a computed column, a joined table's field: writableField). */
export function controlEnabled(c: ControlDef, snap: RecordSnapshot, f: SourceField | null): { disabled: boolean; readOnly: boolean } {
  if (isUnbound(c)) return { disabled: prop(c, 'Enabled') === false, readOnly: prop(c, 'Locked') === true };   // its value is the form's
  return {
    disabled: prop(c, 'Enabled') === false,
    readOnly: prop(c, 'Locked') === true || !snap.editable || snap.busy || !f || !snap.info || f.type === 'autoNumber' || !writableField(f, snap.info),
  };
}

/** The option (a child with an Option Value) whose value is the group's: its name, else null. */
export function optionGroupValue(group: ControlDef, stored: SqlValue): string | null {
  if (stored === null || stored === '') return null;
  const v = Number(stored);
  return (group.children ?? []).find((k) => typeof k.props.OptionValue === 'number' && k.props.OptionValue === v)?.name ?? null;
}
