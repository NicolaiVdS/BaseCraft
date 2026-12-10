// What the command line accepts for a field, a lookup, an index: the key lists are those of src/shared/field-types (typed Records
// there: a new application property fails to compile until it is listed), the value kinds and texts below describe them for the
// refusals, `describe` and `help`.
import type { FieldProps, FieldType, LookupProps, NumberSize } from '../shared/field-types';
import { fail, type OpOutcome } from './errors';

type KnownKeys<T> = T extends unknown ? keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K] } : never;
export interface ValueDoc { kind: 'boolean' | 'string' | 'integer' | 'number' | 'enum' | 'stringArray' | 'numberArray' | 'object' | 'any'; values?: readonly string[]; doc: string }

const FIELD_TYPE_SET: Record<FieldType, true> = { autoNumber: true, shortText: true, longText: true, number: true, currency: true, dateTime: true, yesNo: true, hyperlink: true, attachment: true }; // a new FieldType fails to compile here
const NUMBER_SIZE_SET: Record<NumberSize, true> = { byte: true, integer: true, longInteger: true, single: true, double: true, decimal: true };
export const FIELD_TYPES: readonly string[] = Object.keys(FIELD_TYPE_SET);
const NUMBER_SIZES = Object.keys(NUMBER_SIZE_SET);

export const FIELD_PROP_DOC: Record<KnownKeys<FieldProps>, ValueDoc> = {
  type: { kind: 'enum', values: FIELD_TYPES, doc: 'The data type (required).' },
  size: { kind: 'integer', doc: 'Short Text: the maximum number of characters, 1 to 255 (default 255).' },
  numberSize: { kind: 'enum', values: NUMBER_SIZES, doc: 'Number: the field size (default longInteger).' },
  precision: { kind: 'integer', doc: 'Number, decimal size: the total number of digits, 1 to 28.' },
  scale: { kind: 'integer', doc: 'Number, decimal size: the digits after the decimal point, 0 to precision.' },
  decimalPlaces: { kind: 'any', doc: 'Number, Currency: "auto" or the number of decimals shown, 0 to 15.' },
  caption: { kind: 'string', doc: 'The column heading shown instead of the name.' },
  description: { kind: 'string', doc: 'The description of the field.' },
  required: { kind: 'boolean', doc: 'A value is required (default false).' },
  allowZeroLength: { kind: 'boolean', doc: 'Text: an empty text is allowed (default true for Short Text). The command line, Python and update queries store a text exactly as given: its spaces are kept, and "" (an empty string) is the empty text, refused when this is false. Typing in a datasheet or a form keeps the spaces before a text and cuts those after it; a cleared cell is Null, and "" typed is the empty text.' },
  textFormat: { kind: 'enum', values: ['plain', 'rich'], doc: 'Long Text: plain text or rich text.' },
  indexed: { kind: 'enum', values: ['no', 'yesDuplicates', 'yesNoDuplicates'], doc: 'The Indexed property: no index, an index that allows duplicates, an index that refuses them (unique).' },
  primaryKey: { kind: 'boolean', doc: 'The field is (part of) the primary key; an AutoNumber is one.' },
  defaultValue: { kind: 'string', doc: 'The default value, as a canonical expression (a text between double quotes, a number, a function call).' },
  validationRule: { kind: 'string', doc: 'The validation rule of the field, as a canonical expression naming only this field.' },
  validationText: { kind: 'string', doc: 'The message shown when the validation rule is broken (255 characters at most).' },
  calculated: { kind: 'string', doc: 'A calculated field: the canonical expression, naming the other stored fields of the table in square brackets; `type` is its result type; the field cannot be written.' },
  format: { kind: 'string', doc: 'The display format (as in Access: "Currency", "dd/mm/yyyy", "#,##0.00").' },
  inputMask: { kind: 'string', doc: 'The input mask (as in Access: "000-0000").' },
  lookup: { kind: 'object', doc: 'The Lookup tab: { kind: "values", values: [...] } or { kind: "table", table } or { kind: "fieldList", table }, with limitToList and the other keys listed under lookup keys.' },
  columnWidth: { kind: 'integer', doc: 'The datasheet column width in twips (0 hides it).' },
};

export const LOOKUP_PROP_DOC: Record<KnownKeys<LookupProps>, ValueDoc> = {
  kind: { kind: 'enum', values: ['values', 'table', 'fieldList'], doc: 'Row Source Type: a value list, a table or query (or SQL), the list of the fields of a table (required).' },
  limitToList: { kind: 'boolean', doc: 'Limit To List (required).' },
  displayControl: { kind: 'enum', values: ['listBox', 'comboBox'], doc: 'Display Control.' },
  boundColumn: { kind: 'integer', doc: 'Bound Column, 1 to 255.' },
  columnCount: { kind: 'integer', doc: 'Column Count, 1 to 255.' },
  columnHeads: { kind: 'boolean', doc: 'Column Heads.' },
  columnWidths: { kind: 'numberArray', doc: 'Column Widths in twips, one per column.' },
  listRows: { kind: 'integer', doc: 'List Rows, 1 to 255.' },
  listWidth: { kind: 'integer', doc: 'List Width in twips.' },
  allowValueListEdits: { kind: 'boolean', doc: 'Allow Value List Edits.' },
  values: { kind: 'stringArray', doc: 'kind "values": the items of the list.' },
  table: { kind: 'string', doc: 'kind "table" or "fieldList": the table or query name (or SQL, for "table").' },
  boundField: { kind: 'string', doc: 'kind "table", older form: the bound field.' },
  displayFields: { kind: 'stringArray', doc: 'kind "table", older form: the displayed fields.' },
};

export const INDEX_DOC = { name: 'The name of the index (1 to 64 characters, not the name of another index).', fields: 'The fields of the index, 1 to 10: field names, or { name, desc } (desc: descending).', unique: 'Duplicates are refused (default false).' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const shown = (v: unknown): string => { const s = JSON.stringify(v); return s === undefined ? String(v) : s.length > 60 ? `${s.slice(0, 57)}...${s.startsWith('"') ? '"' : ''}` : s; };

/** A refusal when `value` is not what `doc` says (type, enumeration), naming `key`, `where` and the value; null when fine. */
export function valueProblem(value: unknown, key: string, doc: ValueDoc, where: string): OpOutcome | null {
  const wrong = (expected: string): OpOutcome => fail('wrongType', { where, key, expected, value: shown(value) });
  switch (doc.kind) {
    case 'boolean': return typeof value === 'boolean' ? null : wrong('boolean');
    case 'string': return typeof value === 'string' ? null : wrong('string');
    case 'integer': return Number.isInteger(value) ? null : wrong('integer');
    case 'number': return typeof value === 'number' && Number.isFinite(value) ? null : wrong('number');
    case 'stringArray': return Array.isArray(value) && value.every((x) => typeof x === 'string') ? null : wrong('stringArray');
    case 'numberArray': return Array.isArray(value) && value.every((x) => Number.isInteger(x)) ? null : wrong('numberArray');
    case 'object': return isObj(value) ? null : wrong('object');
    case 'enum': return typeof value === 'string' && doc.values!.includes(value) ? null : fail('notOneOf', { where, key, value: shown(value), list: doc.values!.join(', ') });
    default: return null;
  }
}
