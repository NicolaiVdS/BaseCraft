// The stored credential of a server source, for the export's links (main process; the password goes to the build script's stdin only).
import type { CredentialStore } from '../credentials';
import { pgKey, pgParams } from '../connectors/postgres/params';
import { msKey, msParams } from '../connectors/sqlserver/params';
import { odbcCredKey } from '../import/odbc';
import type { Credential } from './access-plan';

/** `store.get(key)` for the source's kind and params as stored (a source with params this version cannot read has none). */
export const credentialsFrom = (store: Pick<CredentialStore, 'get'>) => (kind: string, params: Record<string, unknown>): Credential | null => {
  try {
    const key = kind === 'postgresql' ? pgKey(pgParams(params)) : kind === 'sqlserver' ? msKey(msParams(params))
      : kind === 'odbc' && typeof params.connection === 'string' ? odbcCredKey(params.connection, typeof params.user === 'string' ? params.user : '') : null;
    return key === null ? null : store.get(key);
  } catch { return null; }
};
