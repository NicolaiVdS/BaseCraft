// The text of a stored value in a datasheet cell and in a list: displayed as formatted, and as edited (a value typed back is read in the region). No grid:
// the forms' row sources and the reports use it too.
import type { SqlValue } from '../../shared/coerce';
import { numberToStored } from '../../shared/coerce';
import type { FieldDef, FieldType } from '../../shared/field-types';
import type { Value } from '../../shared/expr/ast';
import { formatValue } from '../../shared/expr/format';
import { maskedDisplay } from '../../shared/expr/input-mask';
import { date, num, str, toSerial } from '../../shared/expr/library';
import { richToPlain } from '../../shared/rich-text';
import { formatCurrency, formatDateTime, formatNumber, localeInfo, type LocaleInfo } from '../../shared/locale-format';

const infos = new Map<string, LocaleInfo>();
export const info = (locale: string): LocaleInfo => {
  let i = infos.get(locale);
  if (!i) infos.set(locale, (i = localeInfo(locale)));
  return i;
};
const STORED_DATE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

/** [display, edit text]. Numbers: grouped display, edit text in the regional form without grouping and with every digit;
 *  dates: the time is left out at midnight, and the edit text keeps a 24 h time that parseDateTime reads back. */
export function texts(field: FieldDef, v: SqlValue, ctx: { locale: string; lang?: 'fr' | 'en'; fourDigitYear?: boolean }): [string, string] {
  const [shown, edit] = plainTexts(field, v, ctx.locale);
  const p = field.props;
  if (!p.format) return [p.type === 'shortText' && p.inputMask && typeof v === 'string' ? maskedDisplay(p.inputMask, v) : shown, edit];
  const value = formatable(v, p.type);
  if (value === undefined) return [shown, edit]; // stored by another tool as something else: shown as stored
  const lang = ctx.lang ?? (ctx.locale.toLowerCase().startsWith('fr') ? 'fr' : 'en');
  return [formatValue(value, p.format, { locale: ctx.locale, lang, decimalPlaces: p.decimalPlaces, ...(ctx.fourDigitYear ? { fourDigitYear: true } : {}) }), edit];
}

/** The stored value as an expression Value (an exact Decimal text goes through a double: formats show at most 15 digits). */
function formatable(v: SqlValue, type: FieldType): Value | undefined {
  if (v === null) return null;
  if (type === 'shortText' || type === 'longText' || type === 'hyperlink') return str(String(v));
  if (typeof v === 'number') return num(v);
  if (typeof v !== 'string') return undefined;
  if (STORED_DATE.test(v)) return date(toSerial(v));
  return /^-?\d+(\.\d+)?$/.test(v) ? num(Number(v)) : str(v);
}

function plainTexts(field: FieldDef, v: SqlValue, locale: string): [string, string] {
  if (v === null) return ['', ''];
  const p = field.props;
  switch (p.type) {
    case 'number':
    case 'currency': {
      if (p.type === 'number' && p.numberSize === 'decimal' && typeof v === 'string') {
        const places = typeof p.decimalPlaces === 'number' ? p.decimalPlaces : p.scale ?? 0;
        return [formatNumber(v, locale, places), v.replace('.', info(locale).decimalSep)];
      }
      if (typeof v !== 'number') return [String(v), String(v)]; // written by another tool: shown as stored
      const display = p.type === 'currency' ? formatCurrency(v, locale)
        : formatNumber(v, locale, typeof p.decimalPlaces === 'number' ? p.decimalPlaces : undefined);
      return [display, numberToStored(v, info(locale))];
    }
    case 'dateTime': {
      const m = typeof v === 'string' ? STORED_DATE.exec(v) : null;
      if (!m) return [String(v), String(v)];
      const date = formatDateTime(`${m[1]} 00:00:00`, locale, true);
      return [formatDateTime(v as string, locale), m[2] === '00:00:00' ? date : `${date} ${m[2]}`];
    }
    case 'longText': // Rich Text: the text of the HTML is shown, the HTML is what is edited (and sanitized when written, coerce)
      return p.textFormat === 'rich' ? [richToPlain(String(v)).replace(/\n+/g, ' '), String(v)] : [String(v), String(v)];
    default:
      return [String(v), String(v)];
  }
}

/** The edit text of a stored value: what the write layer reads back in the region. */
export const editText = (field: FieldDef, v: SqlValue, locale: string): string => plainTexts(field, v, locale)[1];

