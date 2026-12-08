// Display error guards. React unmounts the whole tree when a render or an effect throws and nothing catches it: one control's
// bug would blank the window and lose every unsaved record and design. DocGuard keeps the failure inside the document that
// raised it; AppGuard (main.tsx) is the last resort for what is outside any document.
import { Component, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import { i18n } from '../i18n';
import { catalogs } from '../../shared/i18n/catalogs';
import type { AppDispatch } from './nav-menu';
import type { DocTab } from '../state/app-state';
import { dropModeGuards } from './ribbon-model';

interface GuardProps { view: string; fallback(error: Error, retry: () => void): ReactNode; children: ReactNode }
/** `view`: a change of it (a tab's mode) mounts the content again, so the ribbon's view switch recovers too. */
class Guard extends Component<GuardProps, { error: Error | null; view: string }> {
  state = { error: null as Error | null, view: this.props.view };
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error : new Error(String(error)) }; }
  static getDerivedStateFromProps(p: GuardProps, s: { view: string }) { return p.view !== s.view ? { error: null, view: p.view } : null; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack); }
  render() { return this.state.error ? this.props.fallback(this.state.error, () => this.setState({ error: null })) : this.props.children; }
}

const details = (id: string, e: Error, label: string) => (
  <details data-testid={id} className="doc-error-details">
    <summary>{label}</summary>
    <pre style={{ textAlign: 'left', whiteSpace: 'pre-wrap', userSelect: 'text' }}>{`${e.message}\n\n${e.stack ?? ''}`}</pre>
  </details>
);

/** The content of one document (tab, window, pop-up, dialog). `design`: its Design view may be offered (decided by the caller, as the ribbon). */
export function DocGuard({ tab, dispatch, design, children }: { tab: DocTab; dispatch: AppDispatch; design: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Guard view={tab.mode} fallback={(e, retry) => (
      <div className="doc-empty muted" role="alert" data-testid="doc-error">
        <strong>{t('doc.error.title')}</strong>
        <span>{t('doc.error.text')}</span>
        {details('doc-error-details', e, t('python.error.traceback'))}
        {/* wrapped: in a small pop-up form the three buttons do not fit on one line */}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 'var(--bc-space-2)' }}>
          <button className="btn" data-testid="doc-error-retry" onClick={retry}>{t('doc.error.retry')}</button>
          {design && <button className="btn" data-testid="doc-error-design" onClick={() => void dispatch({ type: 'setMode', id: tab.id, mode: 'design' })}>{t('ribbon.cmd.viewDesign')}</button>}
          {/* the dead content cannot be saved: no question, and what it had registered must not hold back a later close */}
          <button className="btn" data-testid="doc-error-close" onClick={() => { dropModeGuards(tab.id); void dispatch({ type: 'close', id: tab.id }); }}>{t('backstage.close')}</button>
        </div>
      </div>
    )}>
      {children}
      {api.e2e && <Tripwire doc={tab} />}
    </Guard>
  );
}

/** The last guard: its panel depends on nothing that may be broken (the translation falls back to English). */
export function AppGuard({ children }: { children: ReactNode }) {
  const tr = (key: string, en: string) => { try { return String(i18n.t(key)) || en; } catch { return en; } };
  return (
    <Guard view="" fallback={(e) => (
      <div className="doc-empty muted" role="alert" data-testid="app-error" style={{ height: '100vh' }}>
        <strong>{tr('doc.error.appTitle', catalogs.en.doc.error.appTitle)}</strong>
        <span>{tr('doc.error.appText', catalogs.en.doc.error.appText)}</span>
        {details('app-error-details', e, tr('python.error.traceback', 'Details'))}
        <button className="btn" data-testid="app-error-reload" onClick={() => window.location.reload()}>{tr('doc.error.reload', catalogs.en.doc.error.reload)}</button>
      </div>
    )}>
      {children}
      {api.e2e && <Tripwire doc={null} />}
    </Guard>
  );
}

// e2e only: window.__bcFail({ kind, name } | 'app' | null) makes that document, or the application, throw in its next render.
type Fail = { kind: string; name: string } | 'app' | null;
let failing: Fail = null;
const listeners = new Set<() => void>();
declare global { interface Window { __bcFail?: (what: Fail) => void } }
if (api?.e2e) window.__bcFail = (what) => { failing = what; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
function Tripwire({ doc }: { doc: { kind: string; name: string } | null }) {
  const f = useSyncExternalStore(subscribe, () => failing);
  if (doc ? typeof f === 'object' && f?.kind === doc.kind && f.name === doc.name : f === 'app') throw new Error('BaseCraft e2e: forced display error');
  return null;
}
