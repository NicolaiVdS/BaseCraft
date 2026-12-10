// Coulisse (onglet Fichier) : Récents, Nouveau, Ouvrir, Enregistrer sous, Compacter et réparer, Récents, Fermer, Options.
import { ArrowLeft, CircleHelp, Database, ExternalLink, FilePlus2, FolderClosed, FolderOpen, History, Info, Save, ScrollText, Settings2, Share2, Wrench, X } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppInfo, BasecraftApi, ContentState, LicenseEntry } from '../../shared/api';
import type { StartupOptions } from '../../shared/startup';
import { api } from '../bridge';
import { PRODUCT_TITLE_KEY, isRuntimeBase } from '../../shared/product';
import { activeDesign } from '../design/active';
import { trapFocus, useErrorDialog } from './Modal';
import { currentBaseOptions } from './startup';
import { SaveAsPage, type SaveChoice } from './SaveAsPage';
import { InfoPage } from './InfoPage';
import { ServePanel } from '../serve/ServePanel';
import { OptionsPage, type OptionsCategory } from './OptionsPage';
import { UpdateBand } from './UpdateBand';
import { assignTips, ENGLISH_BACKSTAGE_LETTERS } from './keytips';

export type Settings = Awaited<ReturnType<BasecraftApi['app']['getSettings']>>;
export type BackstageView = 'home' | 'options' | 'about' | 'saveAs' | 'serve' | 'info';

/** File › About: product, version, copyright, licence, and the versions of what BaseCraft is built on. */
function About() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [licenses, setLicenses] = useState<LicenseEntry[] | null>(null);
  useEffect(() => { void api.app.info().then(setInfo); }, []);
  if (!info) return null;
  const link = (testid: string, label: string, url: string) => (
    <button type="button" className="btn" data-testid={testid} onClick={() => void api.app.openExternal(url)}>
      <ExternalLink className="ic" aria-hidden />{label}
    </button>
  );
  const rows: [string, string][] = [
    ['electron', info.electron], ['chromium', info.chromium], ['node', info.node], ['sqlite', info.sqlite], ['platform', `${info.platform} ${info.arch}`],
  ];
  return (
    <section className="bs-panel bs-about" data-testid="about">
      <h1>{t('about.title')}</h1>
      <p className="bs-about-product"><Database className="ic" aria-hidden /><span>{t(PRODUCT_TITLE_KEY)}</span>
        <span className="bs-about-version" data-testid="about-version">{t('about.version', { version: info.version })}</span></p>
      <p className="muted">{t('about.tagline')}</p>
      <p>{info.copyright}</p>
      <p>{t('about.licence', { licence: info.licence })}</p>
      <h2>{t('about.components')}</h2>
      <dl className="bs-about-versions">
        {rows.map(([k, v]) => <div key={k}><dt>{t(`about.${k}`)}</dt><dd data-testid={`about-${k}`}>{v}</dd></div>)}
      </dl>
      <div className="bs-about-links">
        {link('about-homepage', t('about.homepage'), info.links.homepage)}
        {link('about-issues', t('about.issues'), info.links.issues)}
        {link('about-licence', t('about.viewLicence'), info.links.licence)}
      </div>
      <button type="button" className="btn" data-testid="bs-about-licenses" onClick={() => (licenses ? setLicenses(null) : void api.app.licenses().then(setLicenses))}>
        {t('about.thirdParty')}
      </button>
      {licenses && (
        <ul className="bs-about-licenses" data-testid="bs-about-licenses-list">
          {licenses.map((l) => <li key={`${l.name}@${l.version}`}>{l.name} {l.version} <span className="muted">{l.license}</span></li>)}
        </ul>
      )}
    </section>
  );
}

interface Props {
  view: BackstageView; onView(v: BackstageView): void;
  onBack: (() => void) | null; // null: no base open, the backstage cannot be left
  hasBase: boolean; settings: Settings | null;
  /** The update question may be shown here (the start screen, or a base with no startup form or macro). */
  updateQuestionOk: boolean;
  onNew(): void; onCloseBase(): void;
  /** shift: Shift held on the click or key that asked for it (the base's startup is bypassed, B3 R4). */
  onOpen(path?: string, shift?: boolean): void;
  readOnly: boolean; onCompact(): void; // A6
  /** File › Info: the open base's active content state, and « Enable Content » (the banner's own function). */
  content: ContentState | undefined; onEnableContent(): void;
  /** File › Info's View Application Log Table (the data macros' USysApplicationLog): absent while the base has none. */
  onViewLog?(): void;
  /** Serve on the network (G8): Choose what to publish (the Publish for web dialog, then the list is saved in the base); absent when no designer is loaded. */
  onServeChoose?(): Promise<void>;
  /** The Save As page (Access's): Save Database As, per choice; Save Object As on the object `saveObjectName` names (null: none). */
  onSaveDatabase(choice: SaveChoice): void; onSaveObject(): void; saveObjectName: string | null;
  /** Options › Base de données active (B3): the forms to choose from; the title and icon saved, to apply at once (R11). */
  forms: readonly string[]; onStartupApplied(o: StartupOptions): void;
  /** The Navigation Options dialog (the shell's), from Base de données active. */
  onNavigationOptions?(): void;
  /** A base behind a stale lock that is not recovered yet: its options cannot be read, so the section waits for the take-over. */
  needsRecovery: boolean;
  /** The open base's path (the section « Filtrer les options de recherche pour … » names it), null without a base. */
  basePath: string | null;
}

const splitPath = (p: string) => {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return { name: p.slice(i + 1), dir: p.slice(0, i) };
};

export function Backstage(p: Props) {
  const design = activeDesign();   // null for a runtime base (.basecraftr)
  const { t, i18n } = useTranslation();
  const first = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const showError = useErrorDialog();
  const runtime = isRuntimeBase(p.basePath);
  const [year4, setYear4] = useState(() => currentBaseOptions().fourDigitYear);   // « Cette base de données » (O2 R11), published at each opening
  const [cat, setCat] = useState<OptionsCategory>('general');   // kept while the Backstage stays open
  useEffect(() => { first.current?.focus(); }, []);
  // The File menu's access keys (shell-02): a letter on each command after Alt, and the letter runs it (Escape goes back, as it does)
  const [tipsOn, setTipsOn] = useState(false);
  const menuTips = (): Map<HTMLElement, string> => {
    const els = [...(root.current?.querySelectorAll<HTMLElement>('.bs-menu button.bs-item:not(:disabled)') ?? [])];
    const prefer = i18n.language === 'en' ? Object.fromEntries(els.flatMap((el, i) => (ENGLISH_BACKSTAGE_LETTERS[el.dataset.testid ?? ''] ? [[String(i), ENGLISH_BACKSTAGE_LETTERS[el.dataset.testid ?? '']!]] : []))) : {};
    const tips = assignTips(els.map((el, i) => ({ id: String(i), label: el.textContent ?? '' })), prefer);
    return new Map(els.map((el, i) => [el, tips.get(String(i))!]));
  };
  useEffect(() => {
    const els = [...(root.current?.querySelectorAll<HTMLElement>('.bs-menu button.bs-item') ?? [])];
    if (!tipsOn) { els.forEach((el) => el.removeAttribute('data-tip')); return; }
    menuTips().forEach((tip, el) => el.setAttribute('data-tip', tip));
    return () => els.forEach((el) => el.removeAttribute('data-tip'));
  }, [tipsOn]);  // eslint-disable-line react-hooks/exhaustive-deps
  const item = (testid: string, Icon: typeof FilePlus2, label: string, onClick: (e: MouseEvent) => void, extra: { disabled?: boolean; active?: boolean } = {}) => (
    <button data-testid={testid} className={`bs-item${extra.active ? ' is-active' : ''}`} disabled={extra.disabled} onClick={onClick}
      aria-current={extra.active || undefined} ref={testid === (p.view === 'info' ? 'bs-info' : 'bs-recent') ? first : undefined}>
      <Icon className="ic" aria-hidden /><span>{label}</span>
    </button>
  );

  const offered = !!design && p.hasBase && !p.needsRecovery;
  const saveYear4 = (v: boolean) => {
    setYear4(v);
    api.base.startup().then((o) => { const next = { ...o, fourDigitYear: v }; return api.base.saveStartup(next).then(() => p.onStartupApplied(next)); })
      .catch((e: unknown) => { setYear4(!v); void showError(e); });
  };
  return (
    <div ref={root} className="backstage" data-testid="backstage" role="dialog" aria-modal="true" aria-label={t('backstage.menu')}
      onKeyUp={(e) => { if (e.key === 'Alt') { e.preventDefault(); setTipsOn((v) => !v); } }}
      onKeyDown={(e) => {
        // Ctrl+O and Ctrl+N also on the start screen (the window's own handler stands back for the Backstage)
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.repeat && (e.key.toLowerCase() === 'o' || (e.key.toLowerCase() === 'n' && !runtime))) {
          e.preventDefault(); if (e.key.toLowerCase() === 'o') p.onOpen(undefined, false); else p.onNew(); return;
        }
        const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
        if ((tipsOn || e.altKey) && !typing && !e.ctrlKey && !e.metaKey && /^[a-z0-9]$/i.test(e.key)) {   // a command's letter runs it
          const hit = [...menuTips()].find(([, tip]) => tip === e.key.toUpperCase());
          if (hit) { e.preventDefault(); setTipsOn(false); hit[0].click(); return; }
        }
        if (e.key === 'Escape' && tipsOn) { e.preventDefault(); setTipsOn(false); } else if (e.key === 'Escape' && p.onBack) { e.preventDefault(); p.onBack(); } else trapFocus(e, root.current);
      }}>
      <aside className="bs-menu">
        {p.onBack
          ? <button className="bs-back iconbtn" data-testid="bs-back" aria-label={t('backstage.back')} title={t('backstage.back')} onClick={p.onBack}><ArrowLeft className="ic" aria-hidden /></button>
          : <div className="bs-back-spacer" />}
        <div className="bs-brand" data-testid="bs-brand"><Database className="ic" aria-hidden />{t(PRODUCT_TITLE_KEY)}</div>
        {item('bs-recent', History, t('backstage.recent'), () => p.onView('home'), { active: p.view === 'home' })}
        {!runtime && item('bs-new', FilePlus2, t('backstage.new'), p.onNew)}
        {item('bs-open', FolderOpen, t('backstage.open'), (e) => p.onOpen(undefined, e.shiftKey))}
        {item('bs-info', Info, t('backstage.info'), () => p.onView('info'), { disabled: !p.hasBase, active: p.view === 'info' })}
        {/* A .basecraftr base creates and rewrites no base (B5 R4) */}
        {!runtime && item('bs-save-as', Save, t('backstage.saveAs'), () => p.onView('saveAs'), { disabled: !p.hasBase, active: p.view === 'saveAs' })}
        {!runtime && item('bs-compact', Wrench, t('backstage.compact'), p.onCompact, { disabled: !p.hasBase || p.readOnly })}
        {p.onViewLog && item('bs-applog', ScrollText, t('backstage.viewLog'), p.onViewLog)}
        {item('bs-serve', Share2, t('backstage.serve'), () => p.onView('serve'), { disabled: !p.hasBase, active: p.view === 'serve' })}
        {item('bs-close', FolderClosed, t('backstage.close'), p.onCloseBase, { disabled: !p.hasBase })}
        <div className="bs-sep" />
        {item('bs-options', Settings2, t('backstage.options'), () => p.onView(p.view === 'options' ? 'home' : 'options'), { active: p.view === 'options' })}
        {item('bs-about', CircleHelp, t('backstage.about'), () => p.onView(p.view === 'about' ? 'home' : 'about'), { active: p.view === 'about' })}
      </aside>
      <main className="bs-content">
        <UpdateBand questionOk={p.updateQuestionOk} stateKey={p.basePath ?? ''} />
        {p.view === 'about' ? <About /> : p.view === 'serve' ? <section className="bs-panel" data-testid="serve-page"><h1>{t('serve.title')}</h1><ServePanel {...(p.onServeChoose ? { onChoose: p.onServeChoose } : {})} /></section> : p.view === 'info' && p.hasBase ? <InfoPage content={p.content} readOnly={p.readOnly} runtime={runtime} onCompact={p.onCompact} onEnableContent={p.onEnableContent} onTrustSettings={() => { setCat('trust'); p.onView('options'); }} /> : p.view === 'saveAs' && !runtime ? <SaveAsPage hasBase={p.hasBase} objectName={p.saveObjectName} onSaveDatabase={p.onSaveDatabase} onSaveObject={p.onSaveObject} /> : p.view === 'home' || p.view === 'saveAs' || p.view === 'info' ? (
          <section className="bs-panel">
            <h1>{t('backstage.recent')}</h1>
            {p.settings?.recentFiles.length && p.settings.recentCount ? (
              <ul className="bs-recent">
                {p.settings.recentFiles.slice(0, p.settings.recentCount).map((f, i) => {
                  const { name, dir } = splitPath(f);
                  return (
                    <li key={f} className="bs-recent-row">
                      <button data-testid={`bs-recent-${i}`} className="bs-recent-item" title={f} onClick={(e) => p.onOpen(f, e.shiftKey)}>
                        <Database className="ic" aria-hidden />
                        <span className="bs-recent-text"><span className="bs-recent-name">{name}</span><span className="muted">{dir}</span></span>
                      </button>
                      {/* shell-05 (Access's « Remove from list »): a file that is gone stays in the list otherwise */}
                      <button type="button" className="iconbtn bs-recent-remove" data-testid={`bs-remove-recent-${i}`} title={t('backstage.removeRecent')} aria-label={t('backstage.removeRecentOf', { name })}
                        onClick={() => { api.app.setSetting('recentFiles', p.settings!.recentFiles.filter((x) => x !== f)).catch((e: unknown) => void showError(e)); }}>
                        <X className="ic" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="muted">{t('backstage.noRecent')}</p>}
          </section>
        ) : (
          <OptionsPage settings={p.settings} cat={cat} onCat={setCat} designers={!!design}
            thisDb={offered && !p.readOnly ? { value: year4, onChange: saveYear4 } : null}
            currentDb={offered && design ? <design.CurrentDatabaseOptions readOnly={p.readOnly} forms={p.forms} onApplied={p.onStartupApplied} onNavigationOptions={p.onNavigationOptions} baseName={splitPath(p.basePath ?? '').name.replace(/\.[^.]*$/, '')} /> : null} />
        )}
      </main>
    </div>
  );
}
