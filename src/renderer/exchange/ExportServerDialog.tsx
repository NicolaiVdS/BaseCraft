// Export › ODBC Database: the engine, the server's login (the connection dialog of the links and the migration), then the schema and
// the name of the new table. Closes with the request; the password never leaves the login step.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostServerKind } from '../../shared/api';
import type { ServerExportRequest } from '../../shared/exchange';
import { ServerLinkDialog } from '../links/ServerLinkDialog';

const ENGINES = ['postgresql', 'sqlserver'] as const;
const DEFAULT_SCHEMA: Record<HostServerKind, string> = { postgresql: 'public', sqlserver: 'dbo' };

export function ExportServerDialog({ name, onClose }: { name: string; onClose(v: ServerExportRequest | null): void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<HostServerKind>('postgresql');
  const [page, setPage] = useState<'engine' | 'login' | 'target'>('engine');
  const [params, setParams] = useState<unknown>(null);
  const [schema, setSchema] = useState('');
  const [table, setTable] = useState(name);
  if (page === 'login') {
    return <ServerLinkDialog kind={kind} pick onClose={(v) => {
      if (v === null || v === true) return onClose(null);
      setParams(v); setSchema(DEFAULT_SCHEMA[kind]); setPage('target');
    }} />;
  }
  if (page === 'target') {
    const ok = schema.trim() !== '' && schema.length <= 128 && table.trim() !== '' && table.length <= 128;
    return (
      <form data-testid="export-server-target" onSubmit={(e) => { e.preventDefault(); if (ok) onClose({ kind, params, schema: schema.trim(), table: table.trim() } as ServerExportRequest); }}>
        <label className="modal-field"><span>{t('migrate.schema')}</span>
          <input data-testid="export-server-schema" autoComplete="off" value={schema} onChange={(e) => setSchema(e.target.value)} /></label>
        <label className="modal-field"><span>{t('exchange.serverTable')}</span>
          <input data-testid="export-server-table" autoComplete="off" value={table} onChange={(e) => setTable(e.target.value)} /></label>
        <div className="modal-buttons">
          <button type="submit" className="btn btn-primary" data-testid="export-server-start" disabled={!ok}>{t('exchange.serverStart')}</button>
          <button type="button" className="btn" data-testid="export-server-cancel" onClick={() => onClose(null)}>{t('dialog.button.cancel')}</button>
        </div>
      </form>
    );
  }
  return (
    <form data-testid="export-server-dialog" onSubmit={(e) => { e.preventDefault(); setPage('login'); }}>
      <p className="modal-message">{t('exchange.serverIntro')}</p>
      <fieldset className="modal-field">
        <legend>{t('migrate.engine')}</legend>
        {ENGINES.map((k) => (
          <label key={k}>
            <input type="radio" name="export-server-engine" data-testid={`export-server-engine-${k}`} checked={kind === k} onChange={() => setKind(k)} />
            {t(`link.kind.${k}`)}
          </label>
        ))}
      </fieldset>
      <div className="modal-buttons">
        <button type="submit" className="btn btn-primary" data-testid="export-server-next">{t('migrate.next')}</button>
        <button type="button" className="btn" data-testid="export-server-cancel" onClick={() => onClose(null)}>{t('dialog.button.cancel')}</button>
      </div>
    </form>
  );
}
