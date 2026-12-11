// An ODBC source's params as bc_sources keeps them (links.ts addOdbcLinks: connection, user, label), with what a source's
// properties add: `writable` (off: every link read-only), and overrides of what the driver's name implies (dialects.ts).
import { odbcCredKey } from '../../import/odbc';
import type { Charset } from './charset';

export interface OdbcParams {
  /** The connection string without any password (a DSN=… or a driver's string). */
  connection: string;
  user: string;
  label: string;
  writable?: boolean;
  dialect?: 'pervasive' | 'generic';
  charset?: Charset;
}

const invalid = (): never => { throw new Error('bc:invalidArgument'); };
const optional = <T>(v: unknown, ok: (x: unknown) => x is T): T | undefined => (v === undefined ? undefined : ok(v) ? v : invalid());
const isString = (x: unknown): x is string => typeof x === 'string';

export function odbcParams(v: unknown): OdbcParams {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return invalid();
  const o = v as Record<string, unknown>;
  if (!isString(o.connection) || o.connection.trim() === '' || o.connection.length > 4096) return invalid();
  const user = optional(o.user, isString) ?? '';
  const label = optional(o.label, isString) ?? '';
  const writable = optional(o.writable, (x): x is boolean => typeof x === 'boolean');
  const dialect = optional(o.dialect, (x): x is OdbcParams['dialect'] => x === 'pervasive' || x === 'generic');
  const charset = optional(o.charset, (x): x is Charset => x === 'utf-8' || x === 'windows-1252');
  return { connection: o.connection, user, label, ...(writable !== undefined && { writable }), ...(dialect && { dialect }), ...(charset && { charset }) };
}
export const odbcKey = (p: OdbcParams): string => odbcCredKey(p.connection, p.user);
export const odbcLabelOf = (p: OdbcParams): string => p.label || p.connection.replace(/\b(PWD|UID|Password|User ?ID)\s*=\s*(\{(?:[^}]|}})*}|[^;]*)/gi, '$1=***');
