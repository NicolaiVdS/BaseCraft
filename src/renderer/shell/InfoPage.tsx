// File › Info, as Access's « Informations » page: the base's name and folder, the buttons that copy its paths and show it in the file
// manager, the security information (does the active content run, and why), Compact and Repair, and the file's facts on the right.
// Not here: « Encrypt with password » (a separate study) and « View and edit database properties » (BaseCraft has no such dialog).
import { Copy, FolderSearch, ShieldAlert, ShieldCheck, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BaseFileInfo, ContentState } from '../../shared/api';
import { api } from '../bridge';
import { useErrorDialog } from './Modal';

interface Props {
  content: ContentState | undefined; readOnly: boolean; runtime: boolean;
  onCompact(): void; onEnableContent(): void; onTrustSettings(): void;
}

export function InfoPage(p: Props) {
  const { t, i18n } = useTranslation();
  const showError = useErrorDialog();
  const [info, setInfo] = useState<BaseFileInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => { api.base.fileInfo().then(setInfo).catch((e: unknown) => void showError(e)); }, [showError]);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!info) return <section className="bs-panel bs-info" data-testid="info-page"><h1>{t('backstage.infoPage.title')}</h1></section>;

  const copy = (text: string) => {
    api.app.writeClipboard(text).then(() => {
      setCopied(true);
      clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 4000);
    }).catch((e: unknown) => void showError(e));
  };
  const btn = (testid: string, Icon: typeof Copy, label: string, run: () => void) => (
    <button type="button" className="btn" data-testid={testid} onClick={run}><Icon className="ic" aria-hidden />{label}</button>
  );
  const num = (n: number, o: Intl.NumberFormatOptions) => new Intl.NumberFormat(i18n.language, o).format(n);
  const size = (b: number) => (b < 1024 ? num(b, { style: 'unit', unit: 'byte' }) : b < 1024 * 1024 ? num(b / 1024, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 1 })
    : b < 1024 ** 3 ? num(b / 1024 ** 2, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }) : num(b / 1024 ** 3, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 2 }));
  const when = (ms: number) => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
  const state = p.content ?? 'none';
  const why = state === 'disabled' ? 'secBlocked' : state === 'none' ? 'secNone' : info.trusted ? 'secTrusted' : 'secApproved';
  const facts: [string, string, string][] = [
    ['size', t('backstage.infoPage.size'), info.size === null ? '-' : size(info.size)],
    ['created', t('backstage.infoPage.created'), info.created === null ? '-' : when(info.created)],
    ['modified', t('backstage.infoPage.modified'), info.modified === null ? '-' : when(info.modified)],
    ['readonly', t('backstage.infoPage.readOnly'), t(p.readOnly || info.fileReadOnly ? 'backstage.infoPage.yes' : 'backstage.infoPage.no')],
  ];
  return (
    <section className="bs-panel bs-info" data-testid="info-page">
      <h1>{t('backstage.infoPage.title')}</h1>
      <p className="bs-info-name" data-testid="info-name" title={info.path}>{info.name}</p>
      <p className="muted bs-info-dir" data-testid="info-dir" title={info.path}>{info.dir}</p>
      <div className="bs-info-buttons">
        {btn('info-copy-path', Copy, t('backstage.infoPage.copyPath'), () => copy(info.path))}
        {btn('info-copy-folder', Copy, t('backstage.infoPage.copyFolder'), () => copy(info.dir))}
        {info.networkPath !== null && btn('info-copy-network', Copy, t('backstage.infoPage.copyNetwork'), () => copy(info.networkPath!))}
        {btn('info-show', FolderSearch, t('backstage.infoPage.showInFolder'), () => void api.base.showInFolder().catch((e: unknown) => void showError(e)))}
      </div>
      <p className="muted bs-info-copied" role="status" aria-live="polite" data-testid="info-copied">{copied ? t('backstage.infoPage.copied') : ''}</p>
      <div className="bs-info-body">
        <div className="bs-info-main">
          <div className={`bs-info-card${state === 'disabled' ? ' is-blocked' : ''}`} data-testid="info-security" data-content={state}>
            {state === 'disabled' ? <ShieldAlert className="ic bs-info-shield" aria-hidden /> : <ShieldCheck className="ic bs-info-shield" aria-hidden />}
            <div>
              <h2>{t('backstage.infoPage.security')}</h2>
              <p data-testid="info-security-text">{t(`backstage.infoPage.${why}`)}</p>
              <div className="bs-info-card-actions">
                {state === 'disabled' && <button type="button" className="btn btn-primary" data-testid="info-enable-content" onClick={p.onEnableContent}>{t('banner.enableContent')}</button>}
                <button type="button" className="bs-info-link" data-testid="info-trust" onClick={p.onTrustSettings}>{t('backstage.infoPage.trustSettings')}</button>
              </div>
            </div>
          </div>
          {!p.runtime && (
            <div className="bs-info-action">
              <button type="button" className="bs-info-big" data-testid="info-compact" disabled={p.readOnly} aria-describedby="info-compact-desc" onClick={p.onCompact}>
                <Wrench className="ic" aria-hidden /><span>{t('backstage.infoPage.compactButton')}</span>
              </button>
              <div>
                <h2>{t('backstage.compact')}</h2>
                <p className="muted" id="info-compact-desc">{t('backstage.infoPage.compactDesc')}</p>
                {p.readOnly && <p data-testid="info-compact-why">{t('backstage.infoPage.compactReadOnly')}</p>}
              </div>
            </div>
          )}
        </div>
        <aside className="bs-info-facts" aria-label={t('backstage.infoPage.facts')}>
          <h2>{t('backstage.infoPage.facts')}</h2>
          <dl>{facts.map(([k, label, v]) => <div key={k}><dt>{label}</dt><dd data-testid={`info-${k}`}>{v}</dd></div>)}</dl>
        </aside>
      </div>
    </section>
  );
}
