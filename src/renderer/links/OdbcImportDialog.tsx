// External Data › Import › ODBC Database (C4; D1: or Link, as Access's Import / Link choice): a data source (a DSN of this computer, or a connection string) and a login, then the
// tables to copy into local tables (LinkForm, as the server imports), then which were imported. The login lives in this dialog's
// fields and in the calls that send it: never in a shared state, never kept.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkInfo, ServerLinkInfo } from '../../shared/api';
import { sameName } from '../../shared/field-types';
import type { ImportProgress } from '../../shared/import-text';
import type { ServerImportResult } from '../../shared/migrate';
import type { OdbcRequest } from '../../shared/odbc';
import { api } from '../bridge';
import { missingSources } from '../database-tools/dependencies';
import { loadDepWorld } from '../database-tools/load-world';
import { errorMessage, useFocusFirst, type ModalApi } from '../shell/Modal';
import { LinkForm } from './LinkDialog';

/** True when tables were imported. */
export async function importOdbcTables(modal: ModalApi): Promise<boolean> {
  return (await modal.custom<true>((close) => <OdbcImportDialog onClose={close} />, { titleKey: 'import.odbc.title' })) === true;
}

/** C: a pass-through's « Autre source ODBC… »: the same source and login form; once the login works, closes with the source as a
 *  pass-through stores it ({ connection (no PWD), user, label, timeout }), never the password. Null: Cancel. */
export function OdbcPickDialog({ onClose }: { onClose(v: Record<string, unknown> | null): void }) {
  return <OdbcImportDialog pick onClose={(v) => onClose(v === true ? null : v)} />;
}

function OdbcImportDialog({ pick, onClose }: { pick?: true; onClose(v: true | Record<string, unknown> | null): void }) {
  const { t } = useTranslation();
  const [dsns, setDsns] = useState<string[]>([]);
  const [dsn, setDsn] = useState('');
  const [connection, setConnection] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [known, setKnown] = useState<LinkInfo[]>([]); // B2: the ODBC sources this front-end already links
  const [canRemember, setCanRemember] = useState(false);
  const [remember, setRemember] = useState(true);
  const [link, setLink] = useState(false); // link the tables (read live on the source) instead of copying them
  const [writable, setWritable] = useState(false); // Link: the tables take changes (off: read-only, the source's `writable`)
  // picked: the tables the base's objects use and it does not have (an Access application converted without its ODBC links): ticked at first
  const [info, setInfo] = useState<{ label: string; tables: ServerLinkInfo['tables']; picked: string[] } | null>(null);
  const [done, setDone] = useState<Extract<ServerImportResult, { ok: true }> | null>(null);
  const noted = useRef(false); // a link that left values empty shows the result: its form must not close the dialog
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useFocusFirst<HTMLFormElement>();
  useEffect(() => { void api.odbc.dsns().then(setDsns, () => setDsns([])); }, []);
  useEffect(() => {
    void api.links.list().then((l) => setKnown(l.filter((x, i) => x.kind === 'odbc' && x.params && l.findIndex((y) => y.sourceId === x.sourceId) === i)), () => undefined);
    void api.links.canRemember().then(setCanRemember, () => setCanRemember(false));
  }, []);
  const req: OdbcRequest = { dsn, connection: dsn === '' ? connection : '', user, password, ...(link && writable && { writable: true }) };
  const ok = dsn !== '' || connection.trim() !== '';
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => { set(e.target.value); setError(null); };

  /** B2: a known source fills the form (its login stays empty: the session's, or a remembered one, is used). */
  const choose = (id: string) => {
    const p = known.find((k) => k.sourceId === id)?.params as { connection?: string; user?: string } | undefined;
    setDsn(''); setConnection(p?.connection ?? ''); setUser(p?.user ?? ''); setPassword(''); setError(null);
  };
  const connect = async () => {
    setBusy(true); setError(null);
    try {
      const got = await api.odbc.inspect(req, canRemember && remember);
      if (pick) return onClose({ connection: got.connection, user: got.user, label: got.label, timeout: 60 });
      const missing = await loadDepWorld(api).then(missingSources, () => []); // unreadable: nothing ticked, as before
      setInfo({ ...got, picked: got.tables.filter((x) => missing.some((m) => sameName(m, x.remote))).map((x) => x.name) });
    } catch (e) {
      const m = errorMessage(e);
      setError(t(m.key, m.params));
    } finally { setBusy(false); }
  };

  if (info && done) {
    return (
      <div data-testid="import-result" className="link-dialog">
        {!link && <p className="modal-message">{t('import.server.done', { names: done.tables.map((x) => x.name).join(', ') })}</p>}
        {done.tables.map((x) => (
          <p key={x.name} className="muted" data-testid={`import-counts-${x.name}`}>{t('import.server.counts', { table: x.name, read: x.read, rows: x.rows, refused: x.refused, changed: x.changed })}
            {x.errorTable ? ` ${t('importText.finish.errors', { count: x.errors, table: x.errorTable })}` : ''}</p>
        ))}
        {done.tables.filter((x) => x.skipped.length).map((x) => (
          <p key={x.name} className="muted" data-testid={`import-skipped-${x.name}`}>{t('import.server.skipped', { table: x.name, names: x.skipped.join(', ') })}</p>
        ))}
        <div className="modal-buttons"><button type="button" className="btn btn-primary" data-testid="import-close" autoFocus onClick={() => onClose(true)}>{t('dialog.button.ok')}</button></div>
      </div>
    );
  }
  if (info) {
    const create = async (names: string[]) => {
      setProgress(null);
      const off = api.odbc.onProgress(setProgress);
      try {
        if (link) {
          const r = await api.odbc.link(req, names); // LinkForm closes the dialog on ok, unless values were left empty: those are said first
          if (r.ok && r.notes?.length) { noted.current = true; setDone({ ok: true, tables: r.notes }); }
          return r;
        }
        const r = await api.odbc.run(req, names);
        if (r.ok) setDone(r);
        return r;
      } finally { off(); }
    };
    const busyNote = (
      <div data-testid="import-progress" className="migrate-progress">
        <p className="modal-message" role="status">{progress?.label
          ? progress.total ? t('migrate.progress', { table: progress.label, done: progress.done, total: progress.total, count: progress.total }) : t('exchange.jobs.read', { object: progress.label })
          : t('migrate.connecting')}</p>
        <progress max={progress?.total || undefined} value={progress?.total ? progress.done : undefined} />
      </div>
    );
    return <LinkForm server header={<p className="path-text" data-testid="link-path">{t('link.source', { path: info.label })}</p>} tables={info.tables} picked={info.picked} create={create}
      okKey={link ? 'link.ok' : 'import.server.ok'} skippedKey="import.server.skippedInline" busyNote={busyNote} onClose={(v) => { if (v === null || (link && !noted.current)) onClose(v); }} />;
  }
  return (
    <form ref={ref} data-testid="odbc-dialog" className="link-dialog" onSubmit={(e) => { e.preventDefault(); if (ok) void connect(); }}>
      {known.length > 0 && (
        <label className="modal-field">
          <span>{t('import.odbc.known')}</span>
          <select data-testid="odbc-known" defaultValue="" onChange={(e) => choose(e.target.value)}>
            <option value="">{t('import.odbc.newConnection')}</option>
            {known.map((k) => <option key={k.sourceId} value={k.sourceId}>{k.path}</option>)}
          </select>
        </label>
      )}
      <label className="modal-field">
        <span>{t('import.odbc.dsn')}</span>
        <select data-testid="odbc-dsn" value={dsn} onChange={edit(setDsn)}>
          <option value="" />
          {dsns.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
      <label className="modal-field">
        <span>{t('import.odbc.connection')}</span>
        <input data-testid="odbc-connection" autoComplete="off" disabled={dsn !== ''} value={connection} onChange={edit(setConnection)} />
      </label>
      <label className="modal-field">
        <span>{t('link.login.user')}</span>
        <input data-testid="odbc-user" autoComplete="off" value={user} onChange={edit(setUser)} />
      </label>
      <label className="modal-field">
        <span>{t('link.login.password')}</span>
        <input data-testid="odbc-password" type="password" autoComplete="off" value={password} onChange={edit(setPassword)} />
      </label>
      <div className="modal-field">
        <label>
          <input type="checkbox" data-testid="odbc-remember" disabled={!canRemember} checked={canRemember && remember} onChange={(e) => setRemember(e.target.checked)} />
          {t('link.login.remember')}
        </label>
        {!canRemember && <span className="muted" data-testid="odbc-no-keyring">{t('link.login.noKeyring')}</span>}
      </div>
      {!pick && <fieldset className="modal-field">
        <label><input type="radio" name="odbc-mode" data-testid="odbc-mode-import" checked={!link} onChange={() => setLink(false)} />{t('import.odbc.modeImport')}</label>
        <label><input type="radio" name="odbc-mode" data-testid="odbc-mode-link" checked={link} onChange={() => setLink(true)} />{t('import.odbc.modeLink')}</label>
        {link && <label className="odbc-writable"><input type="checkbox" data-testid="odbc-writable" checked={writable} onChange={(e) => setWritable(e.target.checked)} />{t('import.odbc.writable')}</label>}
      </fieldset>}
      {error && <p className="modal-error" role="alert" data-testid="odbc-error">{error}</p>}
      <div className="modal-buttons">
        <button type="submit" className="btn btn-primary" data-testid="odbc-connect" disabled={busy || !ok}>{t('link.server.connect')}</button>
        <button type="button" className="btn" data-testid="odbc-cancel" disabled={busy} onClick={() => onClose(null)}>{t('dialog.button.cancel')}</button>
      </div>
    </form>
  );
}
