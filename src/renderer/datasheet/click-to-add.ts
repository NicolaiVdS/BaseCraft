// Click to Add: the type of the field a typed value creates, as Access guesses it (Access's help: a date is Date/Time, a currency
// amount Currency, a percentage a Number shown as a percentage, a web address Hyperlink, yes / no words Yes/No, a whole number Number,
// a decimal Number (Double), anything else Short Text). Sources: Access's help (« Add a field to a table »: the type is detected from the first data typed) and judgement.
// Measured with a hidden Access (TransferText import of one column per kind, which is NOT the datasheet's code, so only the common rules are taken from it): whole
// number -> Long Integer, decimal -> Double, ISO date -> Date/Time; the import leaves currency, percent, Yes/No and URL as Text and reads 007 as a number (a code:
// kept as text here). Click to Add itself cannot be driven by a script.
import type { FieldType, NumberSize } from '../../shared/field-types';
import { parseDecimal, parseDateTime, type LocaleInfo } from '../../shared/locale-format';

export interface GuessedField { type: FieldType; numberSize?: NumberSize; /** a named format of the new field */ format?: 'percent' | 'currency'; /** the value to store, as the type reads it */ value: string | number | boolean }

const CURRENCY = /^([-+]?)\s*(?:[$€£¥]\s*)(.+)$|^(.+?)\s*(?:[$€£¥])$/;
const WORDS: Record<string, boolean> = { yes: true, no: false, true: true, false: false, oui: true, non: false, ja: true, nein: false, sí: true, si: true, sim: true, não: false, nao: false };

export function guessField(text: string, info: LocaleInfo): GuessedField {
  const s = text.trim();
  if (/^(https?:\/\/|www\.|ftp:\/\/|mailto:)\S+$/i.test(s)) return { type: 'hyperlink', value: s };
  if (Object.hasOwn(WORDS, s.toLowerCase())) return { type: 'yesNo', value: WORDS[s.toLowerCase()]! };
  const cur = CURRENCY.exec(s);
  if (cur) {
    const d = parseDecimal(`${cur[1] ?? ''}${cur[2] ?? cur[3]}`, info);
    if (d !== null) return { type: 'currency', format: 'currency', value: d };
  }
  const pct = /^(.+?)\s*%$/.exec(s);
  if (pct) {
    const d = parseDecimal(pct[1]!, info);
    if (d !== null) return { type: 'number', numberSize: 'double', format: 'percent', value: Number(d) / 100 };
  }
  const n = parseDecimal(s, info);
  if (n !== null && !/^[-+]?0\d/.test(s)) {   // 007 is a code: text
    if (/^-?\d+$/.test(n) && Math.abs(Number(n)) <= 2147483647) return { type: 'number', numberSize: 'longInteger', value: Number(n) };
    return { type: 'number', numberSize: 'double', value: Number(n) };
  }
  if (/\d/.test(s) && /[/.\-:]/.test(s)) {
    const iso = parseDateTime(s, info);
    if (iso !== null) return { type: 'dateTime', value: iso };
  }
  return { type: 'shortText', value: s };
}
