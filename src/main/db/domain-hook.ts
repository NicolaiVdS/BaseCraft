// Where file-format.ts finds the domain functions of a connection (src/main/query/domain.ts sets it when it loads): kept apart so that
// the two do not import each other.
import type { DatabaseSync } from 'node:sqlite';
import type { SqlOut } from '../../shared/expr/sql';

export type DomainSqlFactory = (db: DatabaseSync, name: string) => (...a: unknown[]) => SqlOut;
export const domainHook: { factory: DomainSqlFactory | null } = { factory: null };
