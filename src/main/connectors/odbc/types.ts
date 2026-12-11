// ODBC catalog rows → BaseCraft designs (as postgres/types.ts does for pg_catalog). SQL type codes from sql.h / sqlext.h.
import type { SqlValue } from '../../../shared/coerce';
import type { FieldDef, FieldProps } from '../../../shared/field-types';
import { roundDecimalString } from '../../../shared/locale-format';
import { serverRefusal, type RemoteTable } from '../connector';
import { cell, fitDecimal, lose } from '../lost';
import { decodeText, fromWire } from './charset';

/** `typeName`: the driver's own name of the type (SQLColumns TYPE_NAME): Pervasive's IDENTITY says the server numbers the column. */
export interface OdbcColumnInfo { name: string; type: number; typeName?: string; size: number; digits: number; nullable: boolean }

const decimal = (precision: number, scale: number): Partial<FieldProps> => ({ type: 'number', numberSize: 'decimal', precision, scale });
/** A column's field; null = skipped (binary, GUID's binary form, anything BaseCraft cannot compare). */
export function odbcField(c: OdbcColumnInfo): FieldDef | null {
  let p: Partial<FieldProps> | undefined;
  switch (c.type) {
    case -6: p = { type: 'number', numberSize: 'byte' }; break; // TINYINT
    case 5: p = { type: 'number', numberSize: 'integer' }; break; // SMALLINT
    case 4: p = { type: 'number', numberSize: 'longInteger' }; break; // INTEGER
    case -5: p = decimal(19, 0); break; // BIGINT: kept exact, as a PostgreSQL int8
    case 2: case 3: p = c.size > 0 && c.size <= 28 && c.digits >= 0 && c.digits <= c.size ? decimal(c.size, c.digits) : decimal(28, Math.min(Math.max(c.digits, 0), 28)); break;
    case 7: p = { type: 'number', numberSize: 'single' }; break; // REAL
    case 6: case 8: p = { type: 'number', numberSize: 'double' }; break; // FLOAT, DOUBLE
    case -7: p = { type: 'yesNo' }; break; // BIT
    case 9: case 10: case 11: case 91: case 92: case 93: p = { type: 'dateTime' }; break;
    case 1: case 12: case -8: case -9: p = c.size > 0 && c.size <= 255 ? { type: 'shortText', size: c.size } : { type: 'longText' }; break;
    case -1: case -10: p = { type: 'longText' }; break;
    case -11: p = { type: 'shortText', size: 38 }; break; // GUID, as text
    default: return null;
  }
  return { name: c.name, props: { required: !c.nullable, indexed: 'no', primaryKey: false, ...p } as FieldProps };
}
/** The row key: the primary key when all its columns are fields, else the narrowest unique index of fields (ties: the first the
 *  driver listed), else none (the table is read-only). */
export function chooseKey(fields: string[], primaryKey: string[], unique: string[][]): string[] {
  const usable = (k: string[]) => k.length > 0 && k.every((n) => fields.includes(n));
  if (usable(primaryKey)) return primaryKey;
  return unique.filter(usable).reduce<string[] | undefined>((best, k) => (!best || k.length < best.length ? k : best), undefined) ?? [];
}
/** An integer column the server numbers itself (Pervasive IDENTITY, SQL Server `int identity`, Access COUNTER, …). */
const generated = (c: OdbcColumnInfo) => [4, 5, -6, -5].includes(c.type) && /identity|autoinc|auto_increment|counter|serial/i.test(c.typeName ?? '');
/** A table's link: its fields, key and skipped columns. A generated column is AutoNumber when it is the whole key (an AutoNumber
 *  elsewhere is no valid design: the table would not link); elsewhere a number never required, the server fills it. */
export function odbcRemoteTable(schema: string, table: string, cols: OdbcColumnInfo[], primaryKey: string[], unique: string[][]): RemoteTable {
  const fields: FieldDef[] = []; const skipped: string[] = [];
  for (const c of cols) { const fd = odbcField(c); if (fd) fields.push(fd); else skipped.push(c.name); }
  const key = chooseKey(fields.map((f) => f.name), primaryKey, unique);
  const auto = new Set(cols.filter(generated).map((c) => c.name));
  for (const fd of fields) {
    if (auto.has(fd.name)) fd.props = key.length === 1 && key[0] === fd.name ? { required: false, indexed: 'no', primaryKey: false, type: 'autoNumber' } : { ...fd.props, required: false };
    if (key.includes(fd.name)) fd.props = { ...fd.props, primaryKey: true, external: true };
  }
  const design = { name: table, fields };
  const bad = serverRefusal(design);
  return { name: table, remote: table, ...(schema ? { schema } : {}), design, key, skipped, ...(bad ? { unsupported: bad } : {}) };
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d*)?)?$/;
const TIME = /^(\d{2}):(\d{2}):(\d{2})(?:\.\d*)?$/;
const DIGITS = /^-?\d+(?:\.\d+)?$/;
/** A value as the helper sends it (the driver's text, a text column's bytes one character each) in `fd`'s stored form: a date
 *  without its fraction, a time on 1899-12-30 (as Access), a decimal exact at its scale, Yes/No 1/0, a text decoded (UTF-8 when its
 *  bytes are, else Windows-1252). A value the field cannot hold is counted (lost.ts) and read as Null. */
export function odbcDecode(fd: FieldDef, raw: string | null): SqlValue {
  cell();
  if (raw === null) return null;
  const p = fd.props;
  const num = raw.replace(/^(-?)\./, '$10.'); // `.5`, `-.5`: some drivers leave out the 0
  switch (p.type) {
    case 'yesNo': return Number(raw) ? 1 : 0;
    case 'dateTime': {
      const t = TIME.exec(raw);
      if (t) return `1899-12-30 ${t[1]}:${t[2]}:${t[3]}`;
      const d = DATE.exec(raw);
      return d && Number(d[1]) >= 100 ? `${d[1]}-${d[2]}-${d[3]} ${d[4] ?? '00'}:${d[5] ?? '00'}:${d[6] ?? '00'}` : lose('invalidDate', fd.name, raw);
    }
    case 'currency': return DIGITS.test(num) ? Number(roundDecimalString(num, 4)) : lose('invalidNumber', fd.name, raw);
    case 'number': case 'autoNumber': {
      if (p.numberSize === 'decimal') return DIGITS.test(num) ? fitDecimal(num, p.precision ?? 28, p.scale ?? 0, roundDecimalString, fd.name) : lose('invalidNumber', fd.name, raw);
      const n = Number(num);
      if (num.trim() === '' || !Number.isFinite(n)) return lose('invalidNumber', fd.name, raw);
      return p.numberSize === 'single' ? Number(n.toPrecision(7)) : n;
    }
    default: return decodeText(fromWire(raw));
  }
}
