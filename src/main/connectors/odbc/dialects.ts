// What an ODBC source's SQL can say, as its driver reports it (SQLGetInfo, helper `open`) and corrected where a known product
// says more than it does. The generator (sql-expr.ts, sql-query.ts) writes ODBC's canonical SQL — SQL-92 and the `{fn …}`,
// `{ts …}` escapes every driver translates — and asks the profile before using a scalar function.
import type { Charset } from './charset';
import type { HelperInfo, OdbcFunctions } from './helper';

export interface OdbcProfile {
  name: 'pervasive' | 'generic';
  /** How the source's texts are written (read: UTF-8 when the bytes are, else Windows-1252). */
  charset: Charset;
  /** The identifier quote; '' when the driver has none. */
  quote: string;
  functions: Required<OdbcFunctions>;
  /** LIKE … {escape '\'} works: a literal % or _ in a pattern can be sent. */
  likeEscape: boolean;
  /** Null sorts lowest (first ascending): as Access, no sort key added. */
  nullsLow: boolean;
  /** SELECT TOP n. */
  top: boolean;
  /** An integer divided by an integer truncates toward zero (Access's \). */
  intDivision: boolean;
  /** TIMESTAMPDIFF counts the boundaries crossed (DateDiff's rule) in every interval it takes. */
  diffBoundaries: boolean;
  /** The statement that gives the key the server generated for this connection's last insert; null when the product is unknown. */
  identity: string | null;
}

/** The ODBC scalar functions the generator uses: their SQLGetInfo mask and bit (sqlext.h). */
export const FN = {
  CONCAT: ['string', 0x1], INSERT: ['string', 0x2], LEFT: ['string', 0x4], LTRIM: ['string', 0x8], LOCATE: ['string', 0x20],
  LCASE: ['string', 0x40], REPEAT: ['string', 0x80], REPLACE: ['string', 0x100], RIGHT: ['string', 0x200], RTRIM: ['string', 0x400],
  SUBSTRING: ['string', 0x800], UCASE: ['string', 0x1000], ASCII: ['string', 0x2000], CHAR: ['string', 0x4000], SPACE: ['string', 0x40000],
  CHAR_LENGTH: ['string', 0x100000],
  ABS: ['numeric', 0x1], FLOOR: ['numeric', 0x200], MOD: ['numeric', 0x800], SIGN: ['numeric', 0x1000], SQRT: ['numeric', 0x4000],
  POWER: ['numeric', 0x100000], TRUNCATE: ['numeric', 0x800000],
  DAYOFMONTH: ['timedate', 0x4], DAYOFWEEK: ['timedate', 0x8], DAYOFYEAR: ['timedate', 0x10], MONTH: ['timedate', 0x20],
  QUARTER: ['timedate', 0x40], WEEK: ['timedate', 0x80], YEAR: ['timedate', 0x100], HOUR: ['timedate', 0x400], MINUTE: ['timedate', 0x800],
  SECOND: ['timedate', 0x1000], TIMESTAMPADD: ['timedate', 0x2000], TIMESTAMPDIFF: ['timedate', 0x4000],
  CONVERT: ['convert', 0x1],
} as const satisfies Record<string, readonly [keyof OdbcFunctions, number]>;
export type OdbcFn = keyof typeof FN;
/** TIMESTAMPADD / TIMESTAMPDIFF intervals: their bit in SQL_TIMEDATE_ADD_INTERVALS / _DIFF_INTERVALS. */
export const TSI = { SQL_TSI_SECOND: 0x2, SQL_TSI_MINUTE: 0x4, SQL_TSI_HOUR: 0x8, SQL_TSI_DAY: 0x10, SQL_TSI_WEEK: 0x20, SQL_TSI_MONTH: 0x40,
  SQL_TSI_QUARTER: 0x80, SQL_TSI_YEAR: 0x100 } as const;
export type Tsi = keyof typeof TSI;

export const has = (p: OdbcProfile, f: OdbcFn): boolean => (p.functions[FN[f][0]] & FN[f][1]) !== 0;

const PERVASIVE = /pervasive|actian zen/i;
/** The last generated key, by product (SQL_DBMS_NAME). */
const IDENTITY: [RegExp, string][] = [[/^(microsoft sql server|sybase|adaptive server|access)/i, 'SELECT @@IDENTITY'],
  [/^sqlite/i, 'SELECT last_insert_rowid()'], [/^(mysql|mariadb)/i, 'SELECT LAST_INSERT_ID()'], [/^postgres/i, 'SELECT lastval()']];
/** Products whose SQL has SELECT TOP n. */
const TOP = /^(microsoft sql server|sybase|adaptive server|pervasive|actian zen)/i;

/** The profile of a connection: Pervasive (Pervasive.SQL 11.30, measured) by its product name, else generic; the source's `dialect` and
 *  `charset` props override. Pervasive v11 lists LIKE's ESCAPE, REPEAT and INSERT but refuses each (probed 2026-12-11). */
export function profileOf(info: HelperInfo, props: { dialect?: string; charset?: Charset } = {}): OdbcProfile {
  const pervasive = props.dialect ? props.dialect === 'pervasive' : PERVASIVE.test(info.dbms);
  const f = info.functions;
  const functions = { string: f.string ?? 0, numeric: f.numeric ?? 0, timedate: f.timedate ?? 0, system: f.system ?? 0, convert: f.convert ?? 0,
    add: f.add ?? 0, diff: f.diff ?? 0, oj: f.oj ?? 0 };
  if (pervasive) functions.string &= ~(FN.REPEAT[1] | FN.INSERT[1]);
  return {
    name: pervasive ? 'pervasive' : 'generic',
    charset: props.charset ?? (pervasive ? 'windows-1252' : 'utf-8'),
    quote: info.quote.trim(),
    functions,
    likeEscape: !pervasive && info.likeEscape,
    nullsLow: info.nullsLow,
    top: pervasive || TOP.test(info.dbms),
    intDivision: pervasive,
    diffBoundaries: pervasive,
    identity: pervasive ? 'SELECT @@IDENTITY' : IDENTITY.find(([re]) => re.test(info.dbms))?.[1] ?? null,
  };
}
