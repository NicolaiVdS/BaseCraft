import { describe, expect, it } from 'vitest';
import type { ControlDef } from '../../shared/design/model';
import { defaultProps, type FieldProps, type FieldType } from '../../shared/field-types';
import type { SourceField, SourceInfo } from '../../shared/record-source';
import { boundField, controlMask, controlTexts, isRichBox, maskedStart, isUnbound } from './control-values';
import { parseMask } from '../../shared/expr/input-mask';
import { editText } from '../datasheet/datasheet-cells';

const NBSP = String.fromCharCode(0xa0); // fr-FR percent (as in format.test.ts)
const bound = (field: string, props: Record<string, unknown> = {}): ControlDef =>
  ({ kind: 'textBox', name: field, left: 0, top: 0, width: 1000, height: 300, props: { ControlSource: field, ...props } });
const sf = (name: string, type: FieldType, props: Partial<FieldProps> = {}): SourceField =>
  ({ name, type, props: { ...defaultProps(type), ...props } as FieldProps });
const info: SourceInfo = { fields: [sf('Prix', 'number'), sf('Nom', 'shortText')], updatable: true, keyTable: 'T', parameters: [] };

describe('boundField', () => {
  it('a field name, case ignored', () => expect(boundField(bound('prix'), info)?.name).toBe('Prix'));
  it('none for an expression, an empty source, an unknown field', () => {
    expect(boundField(bound('=[Prix]'), info)).toBeNull();
    expect(boundField(bound(''), info)).toBeNull();
    expect(boundField({ ...bound(''), props: {} }, info)).toBeNull();
    expect(boundField(bound('Absent'), info)).toBeNull();
  });
});

describe('controlTexts', () => {
  it('control texts use control format then field format', () => {
    expect(controlTexts(bound('Prix', { Format: 'percent' }), sf('Prix', 'number', { numberSize: 'double', format: 'fixed' }), 0.5, undefined, { locale: 'fr-FR', lang: 'fr' }).display).toBe(`50,00${NBSP}%`);
    expect(controlTexts(bound('Prix'), sf('Prix', 'number', { numberSize: 'double' }), 0.5, '0,7', { locale: 'fr-FR', lang: 'fr' })).toEqual({ display: '0,7', edit: '0,7' });
  });
  it('empty control format falls back, decimal places stored as text', () => {
    const frCtx = { locale: 'fr-FR', lang: 'fr' as const };
    expect(controlTexts(bound('P', { Format: '' }), sf('P', 'number', { numberSize: 'double', format: 'fixed' }), 2, undefined, frCtx).display).toBe('2,00');
    expect(controlTexts(bound('P', { Format: 'fixed', DecimalPlaces: '0' }), sf('P', 'number', { numberSize: 'double' }), 2, undefined, frCtx).display).toBe('2');
  });
  it('field format and edit text when the control sets none; a typed null is blank', () => {
    const frCtx = { locale: 'fr-FR', lang: 'fr' as const };
    expect(controlTexts(bound('P'), sf('P', 'number', { numberSize: 'double', format: 'fixed', decimalPlaces: 1 }), 2.26, undefined, frCtx))
      .toEqual({ display: '2,3', edit: '2,26' });
    expect(controlTexts(bound('P', { DecimalPlaces: 'auto' }), sf('P', 'number', { numberSize: 'double', format: 'fixed', decimalPlaces: 1 }), 2, undefined, frCtx).display)
      .toBe('2,00');
    expect(controlTexts(bound('P'), sf('P', 'number'), 2, null, frCtx)).toEqual({ display: '', edit: '' });
  });
});

describe('isUnbound', () => {
  it('an input control without Control Source, combo and list boxes included (Access: a search list)', () => {
    for (const kind of ['textBox', 'checkBox', 'optionGroup', 'comboBox', 'listBox'] as const) expect(isUnbound({ ...bound(''), kind, props: {} })).toBe(true);
    expect(isUnbound({ ...bound('Nom'), kind: 'comboBox' })).toBe(false);
    expect(isUnbound({ ...bound(''), kind: 'label', props: {} })).toBe(false);
  });
});

describe('controlMask (a text box\'s Input Mask)', () => {
  it('the control\'s mask shows a text stored without its literals; none on a field no mask applies to, or unreadable', () => {
    const c = bound('Tel', { InputMask: '00-00' });
    expect(controlTexts(c, sf('Tel', 'shortText'), '1234', undefined, { locale: 'fr-FR', lang: 'fr' }).display).toBe('12-34');
    expect(controlMask(c, sf('Tel', 'shortText'))?.slots.length).toBe(5);
    expect([controlMask(c, sf('Tel', 'longText')), controlMask(bound('Tel', { InputMask: 'abc;9' }), sf('Tel', 'shortText')), controlMask(bound('Tel'), sf('Tel', 'shortText'))]).toEqual([null, null, null]);
  });
});

describe('maskedStart (what a masked box starts from)', () => {
  const day = sf('Jour', 'dateTime'), fr = 'fr-FR';
  const start = (mask: string, stored: string) => maskedStart(parseMask(mask), day, editText(day, stored, fr), fr);
  it('a date under a two-digit-year mask starts with the year the mask has room for, when it reads back as the same date', () => {
    expect(editText(day, '2024-03-12 00:00:00', fr)).toBe('12/03/2024');
    expect(start('00/00/00', '2024-03-12 00:00:00')).toBe('12/03/24');
    expect(start('00/00/0000', '2024-03-12 00:00:00')).toBe('12/03/2024');
  });
  it('null when typing through the mask would change the value: a year the two digits read as another century, a time the mask has no room for', () => {
    expect(start('00/00/00', '1924-03-12 00:00:00')).toBeNull();
    expect(start('00/00/0000', '2024-03-12 14:30:00')).toBeNull();
  });
  it('a time without its seconds; a text that fills the mask, null for one that does not', () => {
    expect(start('00:00', '1899-12-30 14:30:00')).toBe('14:30');
    const tel = (v: string) => maskedStart(parseMask('00-00'), sf('Tel', 'shortText'), v, fr);
    expect([tel('1234'), tel('12-34'), tel('+3312345'), tel('')]).toEqual(['1234', '12-34', null, '']);
  });
});

describe('Text Format of a text box', () => {
  const note = (props: Partial<FieldProps> = {}) => sf('Note', 'longText', props);
  it('the box decides when it says plain or rich, else its Long Text field does', () => {
    expect([isRichBox(bound('Note'), note()), isRichBox(bound('Note'), note({ textFormat: 'rich' }))]).toEqual([false, true]);
    expect([isRichBox(bound('Note', { TextFormat: 'rich' }), note()), isRichBox(bound('Note', { TextFormat: 'plain' }), note({ textFormat: 'rich' }))]).toEqual([true, false]);
    expect(isRichBox(bound('Note', { TextFormat: 'auto' }), note({ textFormat: 'rich' }))).toBe(true);
    expect(isRichBox(bound('Nom', { TextFormat: 'rich' }), sf('Nom', 'shortText'))).toBe(false);   // rich text is a Long Text's
  });
  it('outside the rich editor (a datasheet, a list) a rich box shows its text, a plain one what is stored', () => {
    const ctx = { locale: 'fr-FR', lang: 'fr' } as const;
    expect(controlTexts(bound('Note', { TextFormat: 'rich' }), note(), '<div><b>gras</b></div>', undefined, ctx).display).toBe('gras');
    expect(controlTexts(bound('Note', { TextFormat: 'plain' }), note({ textFormat: 'rich' }), '<b>gras</b>', undefined, ctx).display).toBe('<b>gras</b>');
  });
});
