// Query tree (A3), engine-independent. Its expressions are the A2 engine's `Expr`. Pure module.
// Stored form: the canonical SQL text (`printSql`, Task 2), read back by `parseSql`.
import type { ServerKind } from '../api';
import type { Expr } from '../expr/ast';
import type { FieldType, NumberSize } from '../field-types';

export type JoinKind = 'inner' | 'left' | 'right';
export type FromItem = { k: 'source'; name: string; alias?: string }               // table or saved query
  | { k: 'derived'; q: SelectQuery; alias: string }
  | { k: 'join'; kind: JoinKind; l: FromItem; r: FromItem; on: Expr };
export type SelectItem = { e: Expr; alias?: string } | { all: true; table?: string };   // * and [T].*
export interface OrderItem { e: Expr; dir: 'asc' | 'desc' }
export interface SelectQuery {
  k: 'select'; distinct: boolean; /** DISTINCTROW: one row for each combination of records of the tables the select list names (Access) */ distinctRow?: true; top?: { n: number; percent: boolean }; items: SelectItem[];
  from: FromItem[] /* comma = cross product */; where?: Expr; groupBy: Expr[]; having?: Expr; orderBy: OrderItem[];
  into?: string /* SELECT … INTO */
  /** The rewritten SELECT of a crosstab (crosstabSelect): the pivot's values are the rows it is read over (the engine joins them), not an aggregate of each record's own. */
  crosstab?: true
}
export interface UnionQuery { k: 'union'; parts: SelectQuery[]; all: boolean[] /* parts.length - 1 */; orderBy: OrderItem[] }
export interface InsertQuery { k: 'insert'; target: string; columns: string[]; source: SelectQuery | { values: Expr[] } }
export interface UpdateQuery { k: 'update'; /** UPDATE DISTINCTROW, kept as written */ distinctRow?: true; from: FromItem; set: { target: Expr /* id */; value: Expr }[]; where?: Expr }
export interface DeleteQuery { k: 'delete'; /** DELETE DISTINCTROW, kept as written */ distinctRow?: true; target?: string /* DELETE [T].* */; from: FromItem; where?: Expr }
/** TRANSFORM value [AS a] SELECT … PIVOT pivot [AS a] [IN (headings)] (B4 R8): `select` holds the row items, FROM, WHERE,
 *  GROUP BY, HAVING and ORDER BY, never DISTINCT, TOP or INTO; headings are literals (num, str, date, bool, Null). */
export interface CrosstabQuery {
  k: 'crosstab'; value: Expr; valueAlias?: string;
  select: SelectQuery;
  pivot: Expr; pivotAlias?: string; headings?: Expr[];
}
export interface ParamDecl { name: string; type: FieldType; numberSize?: NumberSize }
export interface Query { params: ParamDecl[]; body: SelectQuery | UnionQuery | InsertQuery | UpdateQuery | DeleteQuery | CrosstabQuery }
/** A select, union or crosstab query (it has a datasheet), not an action query. */
export const isSelectBody = ({ body }: Query): boolean => body.k === 'union' || body.k === 'crosstab' || (body.k === 'select' && body.into === undefined);
/** Definition stored in `bc_objects` for a query; unknown keys are kept. */
/** C6 R2, R3: a pass-through's connection (the connector's params, never a password) and Returns Records. 'odbc': `params` is
 *  { connection (no PWD), user, label, timeout } (an ODBC source, driven by src/main/import/odbc.ts). */
export interface PassThroughProps { kind: ServerKind | 'odbc'; params: Record<string, unknown>; returnsRecords: boolean }
export interface QueryDefinition { formatVersion: '1.0' | '2.0'; sql: string; layout?: QbeLayout; passThrough?: PassThroughProps; [unknownKey: string]: unknown }
export interface QbeLayout { tables: Record<string /* alias */, { x: number; y: number }>; widths?: number[] }
