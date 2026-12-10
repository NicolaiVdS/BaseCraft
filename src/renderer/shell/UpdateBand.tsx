// The question and the notice of a newer version (batch 30): one band under the ribbon, never modal, never takes the focus.
import { Info, TriangleAlert, X } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import { closeQuestion, putOff, useUpdate } from './update';

/** `questionOk`: the question may be shown now (the start screen, or a base that opens with no startup form or macro). */
export function UpdateBand({ questionOk, stateKey }: { questionOk: boolean; stateKey: string }) {
  const { t } = useTranslation();
  const { state, questionClosed, laterVersion } = useUpdate(stateKey);
  const asking = state.available && state.ask && questionOk && !questionClosed;
  useEffect(() => { if (asking) void api.app.updateAnswer('shown').catch(() => undefined); }, [asking]);   // counted once per start by the main process

  if (asking) {
    return (
      <div className="banners"><div className="banner banner-info" data-testid="update-question" role="status">
        <Info className="ic" aria-hidden />
        <span className="banner-text"><strong>{t('update.question')}</strong> {t('update.explain')}</span>
        <button className="btn btn-sm" data-testid="update-yes" onClick={() => void api.app.updateAnswer('yes')}>{t('update.yes')}</button>
        <button className="btn btn-sm" data-testid="update-no" onClick={() => void api.app.updateAnswer('no')}>{t('update.no')}</button>
        <button className="iconbtn" data-testid="update-question-close" aria-label={t('banner.dismiss')} title={t('banner.dismiss')} onClick={closeQuestion}><X className="ic ic-sm" aria-hidden /></button>
      </div></div>
    );
  }
  const n = state.available ? state.newer : null;
  if (!n || (laterVersion === n.version)) return null;
  return (
    <div className="banners"><div className={`banner ${n.important ? 'banner-warning' : 'banner-info'}`} data-testid={n.important ? 'update-important' : 'update-notice'} role={n.important ? 'alert' : 'status'}>
      {n.important ? <TriangleAlert className="ic" aria-hidden /> : <Info className="ic" aria-hidden />}
      <span className="banner-text">{n.important ? <strong>{t('update.available', { version: n.version })}</strong> : t('update.available', { version: n.version })}{n.important && ` ${t('update.importantWhy')}`}</span>
      <button className="btn btn-sm" data-testid="update-whatsnew" onClick={() => void api.app.updateWhatsNew().catch(() => undefined)}>{t('update.whatsNew')}</button>
      <button className="btn btn-sm" data-testid="update-later" onClick={() => putOff(n.version)}>{t('update.later')}</button>
      {!n.important && <button className="btn btn-sm" data-testid="update-skip" onClick={() => void api.app.updateSkip()}>{t('update.skip')}</button>}
    </div></div>
  );
}
