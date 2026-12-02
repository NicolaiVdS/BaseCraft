// Valeur d'un contrôle dépendant (Control Source = un champ) : champ lié et textes affiché / modifiable. Module pur.
import type { ControlDef } from '../../shared/design/model';
import { coerce, type CellInput, type SqlValue } from '../../shared/coerce';
import { checkMasked, parseMask, type Mask } from '../../shared/expr/input-mask';
import { infoOf } from '../../shared/expr/library';
import { MASK_TYPES, sameName } from '../../shared/field-types';
import { showsRich } from '../../shared/rich-text';
import type { SourceField, SourceInfo } from '../../shared/record-source';
import { texts } from '../datasheet/datasheet-cells';

/** The bound field: a Control Source without `=` naming a source field (case ignored), else null. */
export function boundField(c: ControlDef, info: SourceInfo): SourceField | null {
  const src = c.props.ControlSource;
  if (typeof src !== 'string' || src === '' || src.startsWith('=')) return null;
  return info.fields.find((f) => sameName(f.name, src)) ?? null;
}

const INPUTS: ControlDef['kind'][] = ['textBox', 'checkBox', 'optionGroup', 'comboBox', 'listBox', 'toggleButton'];
/** An unbound input: a text box, check box, option group, combo or list box with no Control Source (its value lives in the form, not in a record). */
export function isUnbound(c: ControlDef): boolean {
  return INPUTS.includes(c.kind) && !c.props.ControlSource;
}

/** DecimalPlaces as the foundation stores it (enum text): 'auto', '0'…'15'; anything else is unset. */
export function dp(v: unknown): 'auto' | number | undefined {
  if (v === 'auto') return 'auto';
  return typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined;
}

/** The Input Mask of a text box bound to a field a mask applies to (MASK_TYPES); null: none, or one that cannot be read. */
export function controlMask(c: ControlDef, f: SourceField | null): Mask | null {
  const text = c.props.InputMask;
  if (c.kind !== 'textBox' || !f || typeof text !== 'string' || !text || !MASK_TYPES.includes(f.type)) return null;
  try { return parseMask(text); } catch { return null; }
}

/** The text a masked box starts from, for a stored value whose edit text is `edit`. A text: `edit`, when it fills the mask. A
 *  number or a date: `edit`, or the same value written shorter (a two-digit year, no `:00` seconds, the time alone), provided it
 *  fills the mask and reads back as the same value. Null otherwise: typing through the mask would cut the value (a phone number
 *  longer than the mask, a year it has no room for), so the box is edited without its mask and the mask is not checked. */
export function maskedStart(mask: Mask, f: SourceField, edit: string, locale: string): string | null {
  if (edit === '') return edit;
  if (f.type === 'shortText') return checkMasked({ ...mask, storeLiterals: true }, edit).ok ? edit : null;
  const info = infoOf(locale), value = coerce(f, edit, info);
  if (!value.ok) return null;
  const shorter = [edit, edit.replace(/^\S+ /, '')].flatMap((t) => [t, t.replace(/:00$/, '')]).flatMap((t) => [t, t.replace(/(\D)\d\d(\d\d)(?!\d)/, '$1$2')]);
  for (const t of shorter) {
    const r = checkMasked({ ...mask, storeLiterals: true }, t), back = r.ok ? coerce(f, r.stored, info) : null;
    if (back?.ok && back.value === value.value) return t;
  }
  return null;
}

/** Typed text as is; otherwise the field's texts with the control's Format and DecimalPlaces winning over the field's. */
export function controlTexts(c: ControlDef, f: SourceField, stored: SqlValue, pending: CellInput | undefined,
  ctx: { locale: string; lang: 'fr' | 'en'; fourDigitYear?: boolean }): { display: string; edit: string } {
  if (pending !== undefined) { const t = pending === null ? '' : String(pending); return { display: t, edit: t }; }
  const format = (typeof c.props.Format === 'string' && c.props.Format) || f.props.format;
  const props = { ...f.props, format, decimalPlaces: dp(c.props.DecimalPlaces) ?? f.props.decimalPlaces, ...(controlMask(c, f) ? { inputMask: c.props.InputMask as string } : {}),
    ...(f.type === 'longText' ? { textFormat: showsRich(c.props.TextFormat, f.props.textFormat) ? 'rich' as const : 'plain' as const } : {}) };
  const [display, edit] = texts({ ...f, props }, stored, ctx);
  return { display, edit };
}

/** A text box bound to a Long Text field shown as Rich Text (the box's Text Format, else the field's): edited and shown as its HTML subset (rich-text.ts). */
export function isRichBox(c: ControlDef, f: SourceField | null): boolean {
  return c.kind === 'textBox' && f?.type === 'longText' && showsRich(c.props.TextFormat, f.props.textFormat);
}
