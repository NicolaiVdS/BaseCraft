import type { FieldType } from '../../shared/field-types';
import { localeInfo, parseDateTime } from '../../shared/locale-format';

function parsed(current: string | number | null | undefined, locale: string): string | null {
  return current == null || current === '' ? null : parseDateTime(String(current), localeInfo(locale));
}

/** YYYY-MM-DD the calendar opens on; '' when the value is empty or unparsable. */
export function pickerDay(current: string | number | null | undefined, locale: string): string {
  return parsed(current, locale)?.slice(0, 10) ?? '';
}

/** Text for the edit: the picked day, keeping the current time when it is not midnight. */
export function pickedText(day: string, current: string | number | null | undefined, locale: string): string {
  const time = parsed(current, locale)?.slice(11);
  return time && time !== '00:00:00' ? `${day} ${time}` : day;
}

/** Access shows no calendar for a time-only format. */
export const isTimeFormat = (format: unknown): boolean => format === 'longTime' || format === 'mediumTime' || format === 'shortTime';

export function showsDatePicker(o: { format?: unknown; type: FieldType; setting: unknown; disabled: boolean; readOnly: boolean; other: boolean; focused: boolean }): boolean {
  return o.type === 'dateTime' && !isTimeFormat(o.format) && o.setting !== 'never' && !o.disabled && !o.readOnly && !o.other && o.focused;
}
