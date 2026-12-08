// Ruban › Format : ce que montrent et font les boîtes (Objet, Police, Taille, Format) et les boutons enfoncés (Gras, Italique,
// Souligné, alignements). Pur : la vue les inscrit par FormatBoxes (registerCommandStates).
import type { TFunction } from 'i18next';
import { flattenControls, type SectionDef } from '../../shared/design/model';
import type { Theme } from '../../shared/design/theme';
import { PROPERTY_CATALOG } from '../../shared/design/properties';
import { FORMATS_BY_TYPE } from '../../shared/expr/format';
import { EMBEDDED_FONTS, isThemeFontRef } from '../../shared/fonts';
import type { CommandId, CommandState } from '../shell/ribbon-model';
import { documentKind, type DesignerAction, type DesignerState } from './designer-model';
import { currentValue, selectionSet, targetsFor } from './format-commands';
import { fontFromLabel, fontLabel, fontWarning, themeFontChoices } from './property-sheet-model';
import { FONT_SIZES } from './units';

export const NAMED_FORMATS = [...FORMATS_BY_TYPE.number, ...FORMATS_BY_TYPE.dateTime];
const SIZE = PROPERTY_CATALOG.find((d) => d.name === 'FontSize' && d.appliesTo.includes('textBox'))!;

export const FONT_NAME_MAX = 255;   // a text property's length, as Access's
const validFont = (text: string) => !!text.trim() && text.trim().length <= FONT_NAME_MAX;

/** A size typed in the box: a whole number within the property's limits; anything else is null (nothing changes). */
export function parseFontSize(text: string): number | null {
  const s = text.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= (SIZE.min ?? 0) && n <= (SIZE.max ?? Infinity) ? n : null;
}

/** The name of the one selected control, section, or the form or report; empty for several controls or for none (cells). */
export function objectText(s: DesignerState, sectionLabel: (sec: SectionDef, i: number) => string, t: TFunction): string {
  const sel = s.selection;
  if (sel.kind === 'doc') return t(`tabs.kind.${documentKind(s)}`);
  if (sel.kind === 'section') return s.doc.sections[sel.index] ? sectionLabel(s.doc.sections[sel.index]!, sel.index) : '';
  return sel.kind === 'controls' && sel.names.length === 1 && !sel.cells?.length && flattenControls(s.doc.sections.flatMap((x) => x.controls)).some((c) => c.name === sel.names[0]) ? sel.names[0]! : '';
}

/** A named format by its translated name; a custom one as written. */
export const formatText = (v: unknown, t: TFunction): string => (typeof v !== 'string' ? '' : (NAMED_FORMATS as string[]).includes(v) ? t(`format.${v}`) : v);

const PRESSED: Partial<Record<CommandId, [string, unknown]>> = {
  bold: ['FontWeight', 'bold'], italic: ['FontItalic', true], underline: ['FontUnderline', true],
  alignLeft: ['TextAlign', 'left'], alignCenter: ['TextAlign', 'center'], alignRight: ['TextAlign', 'right'],
};

const PROPERTY_OF: Partial<Record<CommandId, string>> = {
  font: 'FontName', fontSize: 'FontSize', bold: 'FontWeight', italic: 'FontItalic', underline: 'FontUnderline', alignLeft: 'TextAlign', alignCenter: 'TextAlign',
  alignRight: 'TextAlign', format: 'Format', currencyFormat: 'Format', percentFormat: 'Format', commaFormat: 'Format', increaseDecimals: 'DecimalPlaces',
  decreaseDecimals: 'DecimalPlaces', fontColor: 'ForeColor', backColor: 'BackColor', shapeFill: 'BackColor', shapeOutline: 'BorderColor',
};

/** What the Format tab's boxes show and do, and its pressed buttons, for the selection `s`. */
export function formatBoxStates(s: DesignerState, send: (a: DesignerAction) => void, sectionLabel: (sec: SectionDef, i: number) => string, theme: Theme, t: TFunction): Partial<Record<CommandId, CommandState>> {
  const docKind = documentKind(s);
  const value = (name: string) => currentValue(s.doc, docKind, s.selection, name);
  // a choice that changes nothing is no undo step
  const write = (values: Record<string, unknown>) => {
    if (Object.entries(values).every(([n, v]) => value(n) === v)) return;
    const a = selectionSet(s.doc, docKind, s.selection, values); if (a) send(a);
  };
  const font = value('FontName'), size = value('FontSize');
  const themed = typeof font === 'string' && isThemeFontRef(font);
  const out: Partial<Record<CommandId, CommandState>> = {
    objectList: { box: { value: objectText(s, sectionLabel, t) } },
    format: { box: { value: formatText(value('Format'), t) } },
    font: { box: {
      value: typeof font === 'string' ? fontLabel(font, theme, t) : '',
      options: [...themeFontChoices(theme, t).map((c) => c.label), ...EMBEDDED_FONTS.map((f) => f.family)],
      apply: (text) => { if (validFont(text)) write({ FontName: fontFromLabel(text.trim(), theme, t) }); },
      valid: validFont,
      note: (draft) => {
        if (draft.trim().length > FONT_NAME_MAX) return { key: 'designer.format.fontLength', params: { max: FONT_NAME_MAX } };
        const w = themed && draft === fontLabel(font as string, theme, t) ? null : fontWarning(draft);
        return w ? { key: w } : null;
      },
    } },
    fontSize: { box: { value: typeof size === 'number' ? String(size) : '', options: FONT_SIZES.map(String),
      apply: (text) => { const n = parseFontSize(text); if (n !== null) write({ FontSize: n }); },
      valid: (text) => parseFontSize(text) !== null,
      note: (draft) => (draft.trim() && parseFontSize(draft) === null ? { key: 'designer.format.sizeLimits', params: { min: SIZE.min, max: SIZE.max } } : null) } },
  };
  for (const [id, [name, on]] of Object.entries(PRESSED) as [CommandId, [string, unknown]][]) out[id] = { active: value(name) === on };
  // one rule for the tab: a command with nothing in the selection that can take its property is off
  for (const [id, name] of Object.entries(PROPERTY_OF) as [CommandId, string][]) {
    out[id] = { ...out[id], enabled: targetsFor(s.doc, s.selection, name).length > 0 };
  }
  return out;
}
