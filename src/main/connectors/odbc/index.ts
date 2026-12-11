// The ODBC connector: a pure descriptor; the helper (driver.ts) starts at the first open(). `helper`: the bc-odbc executable,
// which main passes down (app-protocol.ts odbcHelper(): resources when packaged, build/odbc-helper/ in development).
import type { Connector } from '../connector';
import { odbcKey, odbcLabelOf, odbcParams, type OdbcParams } from './params';

export const odbcConnector = (helper: string): Connector<OdbcParams> => ({
  kind: 'odbc',
  // pass-through: session.runOdbc (the isql/PowerShell runner), not this connector
  capabilities: { passThrough: false, conflict: 'values', transactions: true, migrate: false },
  params: odbcParams,
  key: odbcKey,
  label: odbcLabelOf,
  open: async (p, c) => {
    if (!helper) throw new Error('bc:linkUnavailable|odbcHelper|'); // main passed none (a host without the helper)
    return (await import('./driver')).openOdbc([helper], p, c);
  },
});
