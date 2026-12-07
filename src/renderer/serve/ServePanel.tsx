// "Serve on the network" (G8): the panel of the desktop's own web server. Start and stop, the addresses to give, the certificate's fingerprint, the accounts of this PC, who is connected, the
// readiness report and the audit log. A page of the File tab (Backstage). Polls the status while it is open. `onChoose` opens Publish for web (the caller's dialog) and saves the list.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import { SERVE_MIN_PASSWORD, type ServeAccount, type ServeBind, type ServeError, type ServeStatus } from '../../shared/serve';
import './serve.css';

const DEFAULT_PORT = 8443;

export function ServePanel({ onChoose }: { onChoose?(): Promise<void> }) {
  const { t } = useTranslation();
  const [st, setSt] = useState<ServeStatus | null>(null);
  const [port, setPort] = useState(String(DEFAULT_PORT));
  const [bind, setBind] = useState<ServeBind>('local');
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<ServeAccount[]>([]);
  const [ready, setReady] = useState<string[]>([]);
  const [audit, setAudit] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const [refused, setRefused] = useState<ServeError | null>(null); // why the last start did not happen: kept until the next action (a status poll must not drop it)
  const [fresh, setFresh] = useState({ name: '', password: '', roles: '' });
  const [pw, setPw] = useState<{ name: string; value: string } | null>(null);

  const refresh = useCallback(async () => { try { setSt(await api.serve.status()); } catch { /* closing */ } }, []);
  useEffect(() => {
    void refresh();
    void api.serve.accounts().then(setAccounts, () => undefined);
    void api.serve.readiness().then(setReady, () => undefined);
    const id = setInterval(() => void refresh(), 2000);
    return () => clearInterval(id);
  }, [refresh]);
  // the saved port and address are the starting values (once, when nothing is running)
  const [seeded, setSeeded] = useState(false);
  useEffect(() => { if (st && !seeded) { setSeeded(true); setPort(String(st.port)); setBind(st.bind); } }, [st, seeded]);

  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setProblem(''); setRefused(null); try { await fn(); } catch (e) { setProblem(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); } finally { setBusy(false); void refresh(); } };
  const start = () => run(async () => { const r = await api.serve.start(Number(port), bind); setSt(r); setRefused(r.error ?? null); void api.serve.readiness().then(setReady, () => undefined); });
  const stop = () => run(async () => setSt(await api.serve.stop()));
  const account = (op: Parameters<typeof api.serve.account>[0], name: string, arg?: string | string[] | boolean, roles?: string[]) => run(async () => setAccounts(await api.serve.account(op, name, arg, roles)));
  const loadAudit = () => void api.serve.audit(50).then(setAudit, () => undefined);
  const portOk = /^\d{1,5}$/.test(port) && Number(port) <= 65535;
  const rolesOf = (s: string) => s.split(',').map((r) => r.trim()).filter(Boolean);
  const addOk = fresh.name.trim() !== '' && fresh.password.length >= SERVE_MIN_PASSWORD;
  if (!st) return <div className="srv" data-testid="serve-panel" />;
  const err = refused ? t(`serve.error.${refused.code}`) + (refused.detail && refused.code !== 'noWhitelist' && refused.code !== 'contentDisabled' ? `
${refused.detail}` : '') : '';

  return (
    <div className="srv" data-testid="serve-panel">
      <p className="muted">{t('serve.intro')}</p>

      <section>
        <h3>{t('serve.server')} <span className={`srv-state ${st.running ? 'on' : ''}`} data-testid="serve-state" data-running={String(st.running)}>{t(st.running ? 'serve.running' : 'serve.stopped')}</span></h3>
        {st.serverTables.length > 0 && <p className="srv-warn" data-testid="serve-server-tables">{t('serve.serverTables', { tables: st.serverTables.join(', ') })}</p>}
        {!st.hasBase && <p className="srv-warn">{t('serve.noBase')}</p>}
        {st.hasBase && !st.published && <p className="srv-warn" data-testid="serve-nolist">{t('serve.noList')}</p>}
        <div className="srv-row">
          <label>{t('serve.port')} <input type="text" inputMode="numeric" data-testid="serve-port" value={port} disabled={st.running || busy} onChange={(e) => setPort(e.target.value)} size={6} /></label>
          <label><input type="radio" name="srv-bind" data-testid="serve-bind-local" checked={bind === 'local'} disabled={st.running || busy} onChange={() => setBind('local')} /> {t('serve.bindLocal')}</label>
          <label><input type="radio" name="srv-bind" data-testid="serve-bind-all" checked={bind === 'all'} disabled={st.running || busy} onChange={() => setBind('all')} /> {t('serve.bindAll')}</label>
        </div>
        {bind === 'all' && <p className="srv-warn" data-testid="serve-lan-note">{t('serve.lanNote')}</p>}
        <div className="srv-row">
          {st.running
            ? <button type="button" className="btn" data-testid="serve-stop" disabled={busy} onClick={() => void stop()}>{t('serve.stop')}</button>
            : <button type="button" className="btn btn-primary" data-testid="serve-start" disabled={busy || !portOk || !st.hasBase} onClick={() => void start()}>{t('serve.start')}</button>}
          {onChoose && !st.fixedList && st.hasBase && !st.running && <button type="button" className="btn" data-testid="serve-choose" onClick={() => void run(async () => { await onChoose!(); })}>{t('serve.choose')}</button>}
        </div>
        <p className="muted" data-testid="serve-stopnote">{t('serve.stopNote')}</p>
        {err && <p className="srv-err" role="alert" data-testid="serve-error">{err}</p>}
        {problem && <p className="srv-err" role="alert" data-testid="serve-problem">{problem}</p>}
      </section>

      {st.running && st.networkChanged && <p className="srv-warn" role="status" data-testid="serve-network-changed">{t('serve.networkChanged')}</p>}
      {st.running && (
        <section data-testid="serve-urls">
          <h3>{t('serve.addresses')}</h3>
          <p className={bind === 'local' ? 'srv-warn' : 'muted'} data-testid="serve-urls-hint">{t(bind === 'local' ? 'serve.localHint' : 'serve.addressesHint')}</p>
          <ul className="srv-list">{st.urls.map((u) => <li key={u}><code>{u}</code></li>)}</ul>
        </section>
      )}

      <section>
        <h3>{t('serve.certificate')}</h3>
        <p className="muted">{t('serve.certificateHint')}</p>
        <p><code className="srv-fp" data-testid="serve-fingerprint">{st.fingerprint ?? t('serve.noCertificate')}</code></p>
      </section>

      <section>
        <h3>{t('serve.accounts')}</h3>
        <p className="muted">{t('serve.accountsHint')}</p>
        {accounts.length > 0 && (
          <table className="dbt-table" data-testid="serve-accounts">
            <thead><tr><th>{t('serve.name')}</th><th>{t('serve.roles')}</th><th /></tr></thead>
            <tbody>{accounts.map((a) => (
              <tr key={a.name} className={a.disabled ? 'srv-off' : ''}>
                <td>{a.name}{a.disabled ? ` (${t('serve.disabled')})` : ''}</td>
                <td><input type="text" aria-label={`${t('serve.roles')} ${a.name}`} data-testid={`serve-roles-${a.name}`} defaultValue={a.roles.join(', ')} onBlur={(e) => { if (rolesOf(e.target.value).join(',') !== a.roles.join(',')) void account('roles', a.name, rolesOf(e.target.value)); }} /></td>
                <td className="srv-actions">
                  {pw?.name === a.name
                    ? <><input type="password" autoComplete="new-password" aria-label={t('serve.newPassword')} data-testid={`serve-newpw-${a.name}`} value={pw.value} onChange={(e) => setPw({ name: a.name, value: e.target.value })} />
                      <button type="button" className="btn" disabled={pw.value.length < SERVE_MIN_PASSWORD} onClick={() => { void account('password', a.name, pw.value).then(() => setPw(null)); }}>{t('serve.save')}</button></>
                    : <button type="button" className="btn" data-testid={`serve-passwd-${a.name}`} onClick={() => setPw({ name: a.name, value: '' })}>{t('serve.password')}</button>}
                  <button type="button" className="btn" data-testid={`serve-disable-${a.name}`} onClick={() => void account('disable', a.name, !a.disabled)}>{t(a.disabled ? 'serve.enable' : 'serve.disable')}</button>
                  <button type="button" className="btn" data-testid={`serve-remove-${a.name}`} onClick={() => void account('remove', a.name)}>{t('serve.remove')}</button>
                </td>
              </tr>))}
            </tbody>
          </table>
        )}
        <div className="srv-row" data-testid="serve-add">
          <input type="text" placeholder={t('serve.name')} aria-label={t('serve.name')} data-testid="serve-new-name" value={fresh.name} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} />
          <input type="password" autoComplete="new-password" placeholder={t('serve.passwordMin', { n: SERVE_MIN_PASSWORD })} aria-label={t('serve.password')} data-testid="serve-new-password" value={fresh.password} onChange={(e) => setFresh({ ...fresh, password: e.target.value })} />
          <input type="text" placeholder={t('serve.rolesHint')} aria-label={t('serve.roles')} data-testid="serve-new-roles" value={fresh.roles} onChange={(e) => setFresh({ ...fresh, roles: e.target.value })} />
          <button type="button" className="btn" data-testid="serve-add-account" disabled={!addOk || busy} onClick={() => { void account('add', fresh.name.trim(), fresh.password, rolesOf(fresh.roles)).then(() => setFresh({ name: '', password: '', roles: '' })); }}>{t('serve.addAccount')}</button>
        </div>
      </section>

      <section>
        <h3>{t('serve.connected')}</h3>
        {st.users.length === 0 ? <p className="muted" data-testid="serve-nobody">{t('serve.nobody')}</p> : (
          <table className="dbt-table" data-testid="serve-users">
            <thead><tr><th>{t('serve.name')}</th><th>{t('serve.address')}</th><th>{t('serve.since')}</th><th>{t('serve.tabs')}</th></tr></thead>
            <tbody>{st.users.map((u, i) => <tr key={i}><td>{u.user}</td><td>{u.ip}</td><td>{new Date(u.since).toLocaleTimeString()}</td><td>{u.tabs}</td></tr>)}</tbody>
          </table>
        )}
      </section>

      <details data-testid="serve-ready">
        <summary>{t('serve.readiness')} ({ready.length})</summary>
        {ready.length === 0 ? <p className="muted">{t('serve.readyNone')}</p> : <ul className="srv-list">{ready.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      </details>
      <details data-testid="serve-audit" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) loadAudit(); }}>
        <summary>{t('serve.audit')}</summary>
        <button type="button" className="btn" onClick={loadAudit}>{t('serve.refresh')}</button>
        <pre className="srv-log">{audit.length ? audit.join('\n') : t('serve.auditNone')}</pre>
      </details>

    </div>
  );
}
