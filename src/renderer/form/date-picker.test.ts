import { describe, expect, it } from 'vitest';
import { pickedText, pickerDay, showsDatePicker } from './date-picker';

describe('pickerDay', () => {
  it('stored value', () => expect(pickerDay('2026-03-04 14:30:00', 'fr-FR')).toBe('2026-03-04'));
  it('pending locale text', () => expect(pickerDay('04/03/2026', 'fr-FR')).toBe('2026-03-04'));
  it('empty', () => expect(pickerDay(null, 'fr-FR')).toBe(''));
  it('unparsable', () => expect(pickerDay('demain', 'fr-FR')).toBe(''));
});
describe('pickedText', () => {
  it('keeps the time part', () => expect(pickedText('2026-03-05', '2026-03-04 14:30:00', 'fr-FR')).toBe('2026-03-05 14:30:00'));
  it('date only', () => expect(pickedText('2026-03-05', '2026-03-04 00:00:00', 'fr-FR')).toBe('2026-03-05'));
  it('empty field', () => expect(pickedText('2026-03-05', null, 'fr-FR')).toBe('2026-03-05'));
});
describe('showsDatePicker', () => {
  const ok = { type: 'dateTime', setting: 'forDates', disabled: false, readOnly: false, other: false, focused: true } as const;
  it('date box with the focus', () => expect(showsDatePicker(ok)).toBe(true));
  it.each([['type', 'shortText'], ['setting', 'never'], ['disabled', true], ['readOnly', true], ['other', true], ['focused', false]])
    ('hidden when %s is %s', (k, v) => expect(showsDatePicker({ ...ok, [k]: v } as never)).toBe(false));
  it.each(['longTime', 'mediumTime', 'shortTime'])('hidden for the time format %s', (format) => expect(showsDatePicker({ ...ok, format })).toBe(false));
  it('default setting', () => expect(showsDatePicker({ ...ok, setting: undefined })).toBe(true));
});
