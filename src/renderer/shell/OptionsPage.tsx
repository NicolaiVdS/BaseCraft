// File › Options (O1): Access's category list on the left, the chosen category on the right. « Générales » and « Paramètres du client »
// are the workstation's settings (settings.json): each change is written at once, the settingsChanged broadcast brings the new values
// back. « Base de données active » is the designers' (B5): Backstage passes it, or null where it is not offered (Runtime, no base).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { SortOrderSelect } from './SortOrderSelect';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Info, LayoutPanelTop, type LucideIcon } from 'lucide-react';
import { accessKey } from './nav-menu';
import type { AppSettings, SettingKey, TrustedLocation, TrustInfo, UpdateState } from '../../shared/api';
import { autoIndexDefault } from '../../shared/auto-index';
import { FontBox } from './FontBox';
import { isUiLanguage, UI_LANGUAGES, type LanguagePack } from '../../shared/i18n';
import { localeInfo } from '../../shared/locale-format';
import { PRODUCT_TITLE_KEY } from '../../shared/product';
import { api } from '../bridge';
import { FONT_SIZES, formatCm, parseCm } from '../designer/units';
import { applyTheme, applyUi } from '../i18n';
import type { Settings } from './Backstage';
import { useErrorDialog, useModal } from './Modal';
import { currentBaseOptions } from './startup';
import { zoomLocked } from '../settings-store';
import { builtInGroups, commandPlaces, mainTabsForOptions, quickAccessChoices, toolTabsForOptions } from './ribbon-model';
import { NO_RIBBON_CUSTOM, type CustomGroup, type RibbonCustom } from '../../shared/ribbon-custom';

export type OptionsCategory = 'general' | 'currentDb' | 'datasheet' | 'designers' | 'client' | 'quickAccess' | 'ribbon' | 'trust';
const MAX_RECENT = 50;   // settings.ts's range of recentCount (0..50)
const MAX_MARGIN = 5670;   // twips: settings.ts's bound of the print margins
const NEW_FIELD_TYPES = ['shortText', 'longText', 'number', 'currency', 'dateTime', 'yesNo', 'hyperlink'] as const;   // no AutoNumber (O3 R3)
const NUMBER_SIZES = ['byte', 'integer', 'longInteger', 'single', 'double', 'decimal'] as const;
const SHEET_FONT_SIZES = [8, 9, 10, 11, 12, 14] as const;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Unreadable or out-of-range text: ONE error dialog (the same refusal as the main process's); the caller sends nothing. */
function useRefuse() {
  const modal = useModal();
  const showError = useErrorDialog();
  // options-V01: the message says the range or the reason (`options.refused.<reason>`), not « The request is not valid »
  return (reason?: 'range' | 'number' | 'folder' | 'fontName' | 'text' | 'template', params?: Record<string, unknown>): null => {
    if (reason) void modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: `options.refused${reason[0]!.toUpperCase()}${reason.slice(1)}`, ...(params ? { params } : {}), buttons: ['ok'] });
    else void showError(new TypeError('bc:invalidArgument'));
    return null;
  };
}

/** A text field written on blur or Enter; a refused value shows the error and the stored value again. The broadcast that only
 *  echoes the value this field sent leaves the draft alone (the user may already be typing the next one), and a value still on
 *  its way is not sent twice (Enter, then blur). */
function useCommit<K extends SettingKey>(k: K, stored: AppSettings[K], parse: (v: string) => AppSettings[K] | null, show: (v: AppSettings[K]) => string = String) {
  const showError = useErrorDialog();
  const [draft, setDraft] = useState(show(stored));
  const sent = useRef<AppSettings[K] | null>(null);
  useEffect(() => {
    if (sent.current === null) setDraft(show(stored));
    else if (sent.current === stored) sent.current = null;   // writes are serialised: our own echo comes last
  }, [stored]);
  const commit = (raw: string) => {
    const v = parse(raw);
    if (v === null) { setDraft(show(sent.current ?? stored)); return; }   // a write still in flight: its value, not the stale stored one
    setDraft(show(v));
    if (v === (sent.current ?? stored)) return;   // a write in flight is the value now: the stale stored one must not swallow a change back to it
    sent.current = v;
    api.app.setSetting(k, v).catch((e: unknown) => { sent.current = null; setDraft(show(stored)); void showError(e); });
  };
  return {
    value: draft, onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: (e: { currentTarget: { value: string } }) => commit(e.currentTarget.value),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget.value); } },   // preventDefault: the error dialog that takes focus must not be answered by this very Enter
  };
}

/** A box or a radio shows its new state at once; the broadcast confirms it, a refusal restores the stored one. */
function useLocal(stored: Settings) {
  const showError = useErrorDialog();
  const [s, setS] = useState(stored);
  useEffect(() => setS(stored), [stored]);
  const put = <K extends SettingKey>(k: K, v: AppSettings[K]) => {
    setS((cur) => ({ ...cur, [k]: v }));
    api.app.setSetting(k, v).catch((err: unknown) => { setS(stored); void showError(err); });
  };
  return { s, setS, put };
}

/** A group of radios on one setting; `opts` are [value, testid, label]. */
function RadioGroup<K extends SettingKey>(p: { id: string; label: string; k: K; value: AppSettings[K]; opts: [AppSettings[K], string, string][]; put(k: K, v: AppSettings[K]): void }) {
  return (
    <div className="bs-field" role="radiogroup" aria-labelledby={`${p.id}-label`}>
      <span id={`${p.id}-label`}>{p.label}</span>
      <div className="bs-indent">
        {p.opts.map(([v, testid, label]) => (
          <label key={testid} className="bs-check">
            <input type="radio" name={p.id} data-testid={testid} checked={p.value === v} onChange={() => p.put(p.k, v)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function BoxRow<K extends 'propertyUpdateOptions' | 'showTableNames' | 'outputAllFields' | 'autoJoin' | 'cursorStopsAtEnds' | 'fourDigitYearAll' | 'gridlinesHorizontal' | 'gridlinesVertical' | 'datasheetFontUnderline' | 'datasheetFontItalic' | 'screenTips' | 'screenTipShortcuts' | 'errorChecking' | 'errorUnassociated' | 'errorNewLabels' | 'errorProperties' | 'errorReport' | 'errorShortcut'>(
  p: { k: K; testid: string; label: string; s: Settings; put(k: K, v: boolean): void; disabled?: boolean }) {
  return (
    <label className="bs-check">
      <input type="checkbox" data-testid={p.testid} checked={p.s[p.k]} disabled={p.disabled} onChange={(e) => p.put(p.k, e.target.checked)} />
      <span>{p.label}</span>
    </label>
  );
}

/** The built-in languages, then those of the language files with how much of the interface they translate. */
function LanguageSelect({ s }: { s: Settings }) {
  const { t, i18n } = useTranslation();
  const showError = useErrorDialog();
  const [files, setFiles] = useState<LanguagePack[]>([]);
  const load = () => api.app.languages().then(setFiles, () => {});
  useEffect(() => { void load(); }, []);
  const add = async () => {
    try {
      const code = await api.app.addLanguage();
      if (code) { await applyUi(s.theme, code, true); await load(); }
    } catch (e) { void showError(e); }
  };
  const percent = (n: number) => new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(n / 100);
  const away = s.locale !== 'system' && !isUiLanguage(s.locale) && s.uiLanguage !== s.locale;   // its file is damaged or gone: English is shown
  return (<>
    <label>
      <span>{t('app.language.label')}</span>
      <select data-testid="opt-lang" value={s.locale} aria-describedby={away ? 'opt-lang-away' : undefined} onChange={(e) => void api.app.setLocale(e.target.value)}>
        {(['system', ...UI_LANGUAGES] as const).map((l) => <option key={l} value={l}>{t(`app.language.${l}`)}</option>)}
        {files.map((p) => <option key={p.code} value={p.code} disabled={!p.texts}>{p.texts ? `${p.name} (${percent(p.percent)})` : t('app.language.damaged', { name: p.name })}</option>)}
        {s.locale !== 'system' && !isUiLanguage(s.locale) && !files.some((p) => p.code === s.locale) && <option value={s.locale}>{s.locale}</option>}
      </select>
    </label>
    {away && <p id="opt-lang-away" className="muted" data-testid="opt-lang-away">{t('app.language.unavailable')}</p>}
    {!(api as { web?: boolean }).web && <div><button type="button" className="btn" data-testid="opt-lang-add" onClick={() => void add()}>{t('app.language.add')}</button></div>}
  </>);
}

function General({ s: stored }: { s: Settings }) {
  const { t } = useTranslation();
  const { s, put } = useLocal(stored);
  const showError = useErrorDialog();
  const refuse = useRefuse();
  const folder = useCommit('defaultFolder', s.defaultFolder, (v) => { const f = v.trim(); return f === '' || /^([A-Za-z]:[\\/]|\\\\|\/)/.test(f) ? f : refuse('folder'); });   // an absolute path only (settings.ts)
  const zoom = useCommit('interfaceZoom', s.interfaceZoom, (v) => { const n = Number(v.trim()); return Number.isInteger(n) && n >= 25 && n <= 300 ? n : refuse('range', { min: 25, max: 300 }); });
  const browse = async () => {
    const dir = await api.app.pickFolder();
    if (dir) await api.app.setSetting('defaultFolder', dir);
  };
  return (<>
    <p className="bs-opthead">{t('options.general.header', { product: t(PRODUCT_TITLE_KEY) })}</p>
    <h2>{t('options.general.ui')}</h2>
    <div className="bs-options">
      <LanguageSelect s={s} />
      <label>
        <span>{t('app.theme.label')}</span>
        <select data-testid="opt-theme" value={s.theme}
          onChange={(e) => {
            const v = e.target.value as AppSettings['theme'];
            applyTheme(v); // at once, not after the round trip
            void api.app.setTheme(v);
          }}>
          {(['system', 'light', 'dark'] as const).map((l) => <option key={l} value={l}>{t(`app.theme.${l}`)}</option>)}
        </select>
      </label>
      <div className="bs-field">
        <label htmlFor="opt-zoom">{t('options.general.interfaceZoom')}</label>
        <div className="bs-icon-row">
          <input id="opt-zoom" type="number" min={25} max={300} step={5} data-testid="opt-zoom" {...zoom} />
          <button type="button" className="btn btn-sm" data-testid="opt-zoom-reset" disabled={s.interfaceZoom === 100}
            onClick={() => void api.app.setSetting('interfaceZoom', 100).catch(showError)}>{t('options.general.interfaceZoomReset')}</button>
        </div>
        {zoomLocked() && <p className="muted" data-testid="opt-zoom-locked">{t('options.general.zoomLockedByBase')}</p>}
      </div>
      <RadioGroup id="opt-previewzoom" label={t('options.general.previewZoom')} k="previewZoom" value={s.previewZoom} put={put}
        opts={[['fitPage', 'opt-previewzoom-fit', t('options.general.previewFit')], ['actual', 'opt-previewzoom-actual', t('options.general.previewActual')]]} />
    </div>
    <div className="bs-options bs-options-after">
      <RadioGroup id="opt-screentips" label={t('options.general.screenTipStyle')} k="screenTips" value={s.screenTips} put={put}
        opts={[[true, 'opt-screentips-on', t('options.general.screenTipsOn')], [false, 'opt-screentips-off', t('options.general.screenTipsOff')]]} />
      <BoxRow k="screenTipShortcuts" testid="opt-screentip-keys" label={t('options.general.screenTipShortcuts')} s={s} put={put} />
    </div>
    <h2>{t('options.general.creation')}</h2>
    <div className="bs-options">
      <SortOrderSelect label={t('options.general.sortOrderNew')} value={s.newSortOrder} testid="opt-sort-order"
        onChange={(id) => void api.app.setSetting('newSortOrder', id).catch(showError)} />
      <div className="bs-field">
        <label htmlFor="opt-default-folder">{t('options.general.defaultFolder')}</label>
        <div className="bs-icon-row">
          <input id="opt-default-folder" type="text" data-testid="opt-default-folder" {...folder} />
          <button type="button" className="btn btn-sm" data-testid="opt-default-folder-browse" onClick={() => void browse().catch(showError)}>
            {t('options.general.browse')}
          </button>
        </div>
      </div>
    </div>
    <UpdateOptions />
  </>);
}

/** Options › General: the notice of a newer version (batch 30). Off until the user says yes; « Check now » is the one request asked for by hand. */
function UpdateOptions() {
  const { t, i18n } = useTranslation();
  const [st, setSt] = useState<UpdateState | null>(null);
  const [msg, setMsg] = useState<'checking' | 'failed' | 'upToDate' | 'found' | null>(null);
  useEffect(() => {
    let live = true;
    void api.app.updateState().then((x) => { if (live) setSt(x); }, () => undefined);
    const off = api.app.onUpdateChanged((x) => { if (live) setSt(x); });
    return () => { live = false; off(); };
  }, []);
  if (!st?.available) return null;
  const on = st.choice === 'yes';
  const when = st.lastCheck === null ? t('update.options.never') : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(st.lastCheck);
  const check = async () => {
    setMsg('checking');
    const r = await api.app.updateCheckNow().catch(() => null);
    setSt(r?.state ?? st);
    setMsg(!r?.ok ? 'failed' : r.state.newer ? 'found' : 'upToDate');
  };
  return (<>
    <h2>{t('update.options.title')}</h2>
    <div className="bs-options" data-testid="opt-update">
      <label className="bs-check">
        <input type="checkbox" data-testid="opt-update-on" checked={on} onChange={(e) => void api.app.updateAnswer(e.target.checked ? 'yes' : 'no')} />
        <span>{t('update.options.on')}</span>
      </label>
      <p className="muted">{t('update.explain')}</p>
      <div className="bs-icon-row">
        <span data-testid="opt-update-last">{t('update.options.last', { date: when })}</span>
        <button type="button" className="btn btn-sm" data-testid="opt-update-check" disabled={!on || msg === 'checking'} onClick={() => void check()}>{t('update.options.checkNow')}</button>
      </div>
      {msg && <p className="muted" role="status" data-testid="opt-update-msg">{msg === 'found' ? t('update.available', { version: st.newer?.version ?? '' }) : t(`update.options.${msg}`)}</p>}
    </div>
  </>);
}

function Client({ s: stored, thisDb, designers }: { s: Settings; thisDb: ThisDb | null; designers: boolean }) {
  const { t } = useTranslation();
  const showError = useErrorDialog();
  const refuse = useRefuse();
  const info = localeInfo(stored.region);
  const margin = (v: string) => {
    const tw = parseCm(v, info);
    return tw === null ? refuse('number') : tw > MAX_MARGIN ? refuse('range', { min: formatCm(0, info, 3), max: formatCm(MAX_MARGIN, info, 3) }) : tw;
  };
  const showMargin = (tw: number) => formatCm(tw, info, 3);   // R9: « 0,635 cm »
  const marginLeft = useCommit('printMarginLeft', stored.printMarginLeft, margin, showMargin);
  const marginRight = useCommit('printMarginRight', stored.printMarginRight, margin, showMargin);
  const marginTop = useCommit('printMarginTop', stored.printMarginTop, margin, showMargin);
  const marginBottom = useCommit('printMarginBottom', stored.printMarginBottom, margin, showMargin);
  const { s, setS, put } = useLocal(stored);   // a box shows its new state at once; the broadcast confirms it
  const recent = useCommit('recentCount', stored.recentCount, (v) => {
    const n = Math.round(Number(v));
    return v.trim() === '' || !Number.isFinite(n) ? null : Math.min(MAX_RECENT, Math.max(0, n));
  });
  const whole = (lo: number, hi: number) => (v: string) => {
    const n = Math.round(Number(v));
    return v.trim() === '' || !Number.isFinite(n) ? null : Math.min(hi, Math.max(lo, n));
  };
  const refresh = useCommit('refreshInterval', stored.refreshInterval, whole(1, 32766));
  const retries = useCommit('updateRetries', stored.updateRetries, whole(0, 10));
  const retryMs = useCommit('updateRetryMs', stored.updateRetryMs, whole(0, 1000));
  const openMode = (testid: string, v: AppSettings['openMode'], label: string) => (
    <label className="bs-check">
      <input type="radio" name="opt-open-mode" data-testid={testid} checked={s.openMode === v}
        onChange={() => {
          setS((cur) => ({ ...cur, openMode: v }));
          api.app.setSetting('openMode', v).catch((err: unknown) => { setS(stored); void showError(err); });
        }} />
      <span>{label}</span>
    </label>
  );
  const lock = (testid: string, label: string, planned = false) => (
    <label className="bs-check" title={planned ? t('ribbon.planned.later') : undefined}>
      <input type="radio" name="opt-record-locking" data-testid={testid} checked={!planned} disabled={planned} readOnly />
      <span>{label}</span>
    </label>
  );
  const check = (testid: string, k: 'openLast' | 'confirmRecordChanges' | 'confirmDocumentDeletions' | 'confirmActionQueries', label: string) => (
    <label className="bs-check">
      <input type="checkbox" data-testid={testid} checked={s[k]}
        onChange={(e) => {
          const v = e.target.checked;
          setS((cur) => ({ ...cur, [k]: v }));
          api.app.setSetting(k, v).catch((err: unknown) => { setS(stored); void showError(err); });
        }} />
      <span>{label}</span>
    </label>
  );
  return (<>
    <p className="bs-opthead">{t('options.client.header')}</p>
    <h2>{t('options.client.editing')}</h2>
    <div className="bs-options">
      <RadioGroup id="opt-enter" label={t('options.client.enter')} k="moveAfterEnter" value={s.moveAfterEnter} put={put}
        opts={[['none', 'opt-enter-none', t('options.client.enterNone')], ['nextField', 'opt-enter-nextField', t('options.client.enterNextField')], ['nextRecord', 'opt-enter-nextRecord', t('options.client.enterNextRecord')]]} />
      <RadioGroup id="opt-entry" label={t('options.client.entry')} k="enterFieldBehavior" value={s.enterFieldBehavior} put={put}
        opts={[['selectAll', 'opt-entry-selectAll', t('options.client.entrySelectAll')], ['start', 'opt-entry-start', t('options.client.entryStart')], ['end', 'opt-entry-end', t('options.client.entryEnd')]]} />
      <RadioGroup id="opt-arrows" label={t('options.client.arrows')} k="arrowKeyBehavior" value={s.arrowKeyBehavior} put={put}
        opts={[['nextField', 'opt-arrows-nextField', t('options.client.arrowsField')], ['nextCharacter', 'opt-arrows-nextCharacter', t('options.client.arrowsChar')]]} />
      <RadioGroup id="opt-cont" label={t('options.client.continuous')} k="continuousArrowKeys" value={s.continuousArrowKeys} put={put}
        opts={[['none', 'opt-cont-none', t('options.client.continuousNone')], ['upDown', 'opt-cont-upDown', t('options.client.continuousUpDown')], ['leftRight', 'opt-cont-leftRight', t('options.client.continuousLeftRight')]]} />
      <BoxRow k="cursorStopsAtEnds" testid="opt-cursor-stop" label={t('options.client.cursorStop')} s={s} put={put} />
      <RadioGroup id="opt-find" label={t('options.client.find')} k="findReplaceDefault" value={s.findReplaceDefault} put={put}
        opts={[['fast', 'opt-find-fast', t('options.client.findFast')], ['general', 'opt-find-general', t('options.client.findGeneral')], ['startOfField', 'opt-find-startOfField', t('options.client.findStart')]]} />
      <div className="bs-field" role="group" aria-labelledby="opt-confirm-label">
        <span id="opt-confirm-label">{t('options.client.confirm')}</span>
        <div className="bs-indent">
          {check('opt-confirm-records', 'confirmRecordChanges', t('options.client.confirmRecords'))}
          {check('opt-confirm-deletions', 'confirmDocumentDeletions', t('options.client.confirmDeletions'))}
          {check('opt-confirm-actions', 'confirmActionQueries', t('options.client.confirmActions'))}
        </div>
      </div>
    </div>
    <h2>{t('options.client.display')}</h2>
    <div className="bs-options">
      <label className="bs-inline">
        <span>{t('options.client.recentCount')}</span>
        <input type="number" min={0} max={MAX_RECENT} step={1} data-testid="opt-recent-count" {...recent} />
      </label>
    </div>
    {designers && (<>
      <h2>{t('options.client.printing')}</h2>
      <div className="bs-options">
        {([['left', 'Left', marginLeft], ['right', 'Right', marginRight], ['top', 'Top', marginTop], ['bottom', 'Bottom', marginBottom]] as const).map(([side, key, m]) => (
          <label key={side} className="bs-inline">
            <span>{t(`options.client.margin${key}`)}</span>
            <input type="text" data-testid={`opt-margin-${side}`} {...m} />
          </label>
        ))}
      </div>
    </>)}
    <h2>{t('options.client.general')}</h2>
    <div className="bs-options">
      <div className="bs-field" role="group" aria-labelledby="opt-year4-label">
        <span id="opt-year4-label">{t('options.client.year4')}</span>
        <div className="bs-indent">
          <label className="bs-check">
            <input type="checkbox" data-testid="opt-year4-db" checked={thisDb ? thisDb.value : currentBaseOptions().fourDigitYear} disabled={!thisDb}
              onChange={(e) => thisDb?.onChange(e.target.checked)} />
            <span>{t('options.client.year4Db')}</span>
          </label>
          <BoxRow k="fourDigitYearAll" testid="opt-year4-all" label={t('options.client.year4All')} s={s} put={put} />
        </div>
      </div>
    </div>
    <h2>{t('options.client.advanced')}</h2>
    <div className="bs-options">
      {check('opt-open-last', 'openLast', t('options.client.openLast', { product: t(PRODUCT_TITLE_KEY) }))}
      <div className="bs-field" role="radiogroup" aria-labelledby="opt-open-mode-label">
        <span id="opt-open-mode-label">{t('options.client.openMode')}</span>
        <div className="bs-indent">
          {openMode('opt-open-mode-shared', 'shared', t('options.client.openModeShared'))}
          {openMode('opt-open-mode-exclusive', 'exclusive', t('options.client.openModeExclusive'))}
        </div>
      </div>
      <div className="bs-field" role="radiogroup" aria-labelledby="opt-record-locking-label">
        <span id="opt-record-locking-label">{t('options.client.recordLocking')}</span>
        <div className="bs-indent">
          {lock('opt-record-locking-none', t('options.client.lockNone'))}
          {lock('opt-record-locking-all', t('options.client.lockAll'), true)}
          {lock('opt-record-locking-edited', t('options.client.lockEdited'), true)}
        </div>
      </div>
      <label className="bs-inline">
        <span>{t('options.client.refreshInterval')}</span>
        <input type="number" min={1} max={32766} step={1} data-testid="opt-refresh-interval" {...refresh} />
      </label>
      <label className="bs-inline">
        <span>{t('options.client.updateRetries')}</span>
        <input type="number" min={0} max={10} step={1} data-testid="opt-update-retries" {...retries} />
      </label>
      <label className="bs-inline">
        <span>{t('options.client.updateRetryMs')}</span>
        <input type="number" min={0} max={1000} step={1} data-testid="opt-update-retry-ms" {...retryMs} />
      </label>
    </div>
  </>);
}

function Datasheet({ stored }: { stored: Settings }) {
  const { t } = useTranslation();
  const { s, put } = useLocal(stored);
  const info = localeInfo(stored.region);
  const showError = useErrorDialog();
  // Unreadable or out-of-range text: the error shows here, nothing is sent and the stored value comes back (the same refusal as the main process's).
  const refuse = useRefuse();
  const width = useCommit('columnWidth', stored.columnWidth, (v) => {
    const tw = parseCm(v, info);
    return tw === null ? refuse('number') : tw < 300 || tw > 31680 ? refuse('range', { min: formatCm(300, info), max: formatCm(31680, info) }) : tw;   // settings.ts's bounds, in twips
  }, (tw) => formatCm(tw, info));
  const size = useCommit('datasheetFontSize', stored.datasheetFontSize, (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 127 ? n : refuse('range', { min: 1, max: 127 });
  });
  return (<>
    <p className="bs-opthead">{t('options.datasheet.header', { product: t(PRODUCT_TITLE_KEY) })}</p>
    <h2>{t('options.datasheet.gridSection')}</h2>
    <div className="bs-options">
      <div className="bs-field" role="group" aria-labelledby="opt-grid-label">
        <span id="opt-grid-label">{t('options.datasheet.gridlines')}</span>
        <div className="bs-indent">
          <BoxRow k="gridlinesHorizontal" testid="opt-grid-h" label={t('options.datasheet.horizontal')} s={s} put={put} />
          <BoxRow k="gridlinesVertical" testid="opt-grid-v" label={t('options.datasheet.vertical')} s={s} put={put} />
        </div>
      </div>
      <label className="bs-inline">
        <span>{t('options.datasheet.columnWidth')}</span>
        <input type="text" data-testid="opt-col-width" {...width} />
      </label>
      <label className="bs-inline">
        <span>{t('options.datasheet.defaultCellEffect')}</span>
        <select data-testid="opt-cell-effect" value={s.datasheetCellEffect} onChange={(e) => put('datasheetCellEffect', e.target.value as Settings['datasheetCellEffect'])}>
          {(['flat', 'raised', 'sunken'] as const).map((e) => <option key={e} value={e}>{t(`datasheet.format.${e}`)}</option>)}
        </select>
      </label>
    </div>
    <h2>{t('options.datasheet.font')}</h2>
    <div className="bs-options">
      <label className="bs-inline">
        <span>{t('options.datasheet.fontSize')}</span>
        <input type="text" inputMode="numeric" list="opt-font-sizes" data-testid="opt-font-size" {...size} />
        <datalist id="opt-font-sizes">{FONT_SIZES.map((n) => <option key={n} value={n} />)}</datalist>
      </label>
      <label className="bs-inline">
        <span>{t('options.datasheet.fontWeight')}</span>
        <select data-testid="opt-font-weight" value={s.datasheetFontWeight} onChange={(e) => put('datasheetFontWeight', Number(e.target.value))}>
          {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{t(`options.datasheet.weight.${w}`)}</option>)}
        </select>
      </label>
      <BoxRow k="datasheetFontUnderline" testid="opt-font-underline" label={t('options.datasheet.underline')} s={s} put={put} />
      <BoxRow k="datasheetFontItalic" testid="opt-font-italic" label={t('options.datasheet.italic')} s={s} put={put} />
      <label className="bs-inline">
        <span>{t('options.datasheet.defaultFontName')}</span>
        <FontBox testId="opt-font-name" label={t('options.datasheet.defaultFontName')} value={s.datasheetFontName} auto={t('options.datasheet.autoColor')} onCommit={(f) => put('datasheetFontName', f)} />
      </label>
    </div>
    <h2>{t('options.datasheet.colorsSection')}</h2>
    <div className="bs-options">
      {([['datasheetFontColor', 'defFontColor', 'font'], ['datasheetBackColor', 'defBackColor', 'back'], ['datasheetAltBackColor', 'defAltBackColor', 'alt'], ['datasheetGridColor', 'defGridColor', 'grid']] as const).map(([k, label, id]) => (
        <div key={k} className="bs-inline" style={{ gap: 8, alignItems: 'center' }} role="group" aria-label={t(`options.datasheet.${label}`)}>
          <span>{t(`options.datasheet.${label}`)}</span>
          <input type="color" className="bs-colorbtn" data-testid={`opt-color-${id}`} value={s[k] || '#808080'} onChange={(e) => put(k, e.target.value.toLowerCase())} />
          <button type="button" className="btn" data-testid={`opt-color-${id}-auto`} disabled={!s[k]} onClick={() => put(k, '')}>{t('options.datasheet.autoColor')}</button>
        </div>
      ))}
    </div>
  </>);
}

function Designers({ stored }: { stored: Settings }) {
  const { t } = useTranslation();
  const { s, put } = useLocal(stored);
  const refuse = useRefuse();
  const textSize = useCommit('defaultTextSize', stored.defaultTextSize, (v) => {
    const n = Number(v);
    return v.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 255 ? n : refuse('range', { min: 1, max: 255 });
  });
  const shown = (v: string | null) => v ?? autoIndexDefault(stored.uiLanguage);
  // A blur on the untouched default list stays null (the language's default), not a stored copy of it.
  const autoIndex = useCommit('autoIndex', stored.autoIndex, (v) => {
    if (v === shown(stored.autoIndex)) return stored.autoIndex;
    return v.length > 255 || CONTROL.test(v) ? refuse('text') : v;
  }, shown);
  const fontName = useCommit('queryFontName', stored.queryFontName, (v) => {
    const n = v.trim();   // it goes into a CSS font-family (settings.ts refuses the same characters)
    return n.length >= 1 && n.length <= 64 && !/["\\;{}<>]/.test(n) && !CONTROL.test(n) ? n : refuse('fontName');
  });
  const template = (v: string) => (v.trim().length <= 64 && !CONTROL.test(v) ? v.trim() : refuse('template'));
  const formTemplate = useCommit('formTemplate', stored.formTemplate, template);
  const reportTemplate = useCommit('reportTemplate', stored.reportTemplate, template);
  const fontSize = useCommit('queryFontSize', stored.queryFontSize, (v) => {
    const n = Number(v);
    return v.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 127 ? n : refuse('range', { min: 1, max: 127 });
  });
  return (<>
    <p className="bs-opthead">{t('options.designers.header')}</p>
    <h2>{t('options.designers.sheetSection')}</h2>
    <div className="bs-options">
      <label className="bs-inline">
        <span>{t('options.designers.sheetFontSize')}</span>
        <select data-testid="opt-sheet-font" value={s.propertySheetFontSize} onChange={(e) => put('propertySheetFontSize', Number(e.target.value) as AppSettings['propertySheetFontSize'])}>
          {SHEET_FONT_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </div>
    <h2>{t('options.designers.tableSection')}</h2>
    <div className="bs-options">
      <label className="bs-inline">
        <span>{t('options.designers.fieldType')}</span>
        <select data-testid="opt-field-type" value={s.defaultFieldType} onChange={(e) => put('defaultFieldType', e.target.value as AppSettings['defaultFieldType'])}>
          {NEW_FIELD_TYPES.map((x) => <option key={x} value={x}>{t(`fieldType.${x}`)}</option>)}
        </select>
      </label>
      <label className="bs-inline">
        <span>{t('options.designers.textSize')}</span>
        <input type="number" min={1} max={255} step={1} data-testid="opt-text-size" {...textSize} />
      </label>
      <label className="bs-inline">
        <span>{t('options.designers.numberSize')}</span>
        <select data-testid="opt-number-size" value={s.defaultNumberSize} onChange={(e) => put('defaultNumberSize', e.target.value as AppSettings['defaultNumberSize'])}>
          {NUMBER_SIZES.map((x) => <option key={x} value={x}>{t(`fieldProp.numberSizes.${x}`)}</option>)}
        </select>
      </label>
      <label className="bs-inline">
        <span>{t('options.designers.autoIndex')}</span>
        <input type="text" data-testid="opt-autoindex" {...autoIndex} />
      </label>
      <BoxRow k="propertyUpdateOptions" testid="opt-property-update" label={t('options.designers.propertyUpdate')} s={s} put={put} />
    </div>
    <h2>{t('options.designers.querySection')}</h2>
    <div className="bs-options">
      <BoxRow k="showTableNames" testid="opt-table-names" label={t('options.designers.tableNames')} s={s} put={put} />
      <BoxRow k="outputAllFields" testid="opt-output-all" label={t('options.designers.outputAll')} s={s} put={put} />
      <BoxRow k="autoJoin" testid="opt-autojoin" label={t('options.designers.autoJoin')} s={s} put={put} />
      <div className="bs-field" role="group" aria-labelledby="opt-query-font-label">
        <span id="opt-query-font-label">{t('options.designers.queryFont')}</span>
        <div className="bs-indent">
          <label className="bs-inline">
            <span>{t('options.designers.fontName')}</span>
            <FontBox testId="opt-query-font" label={t('options.designers.fontName')} value={fontName.value} onCommit={(f) => { fontName.onChange({ target: { value: f } }); fontName.onBlur({ currentTarget: { value: f } }); }}
              onRefuse={(f) => { fontName.onChange({ target: { value: f } }); fontName.onBlur({ currentTarget: { value: f } }); }} />
          </label>
          <label className="bs-inline">
            <span>{t('options.designers.fontSize')}</span>
            <input type="text" inputMode="numeric" list="opt-query-sizes" data-testid="opt-query-size" {...fontSize} />
            <datalist id="opt-query-sizes">{FONT_SIZES.map((n) => <option key={n} value={n} />)}</datalist>
          </label>
        </div>
      </div>
    </div>
    <h2>{t('options.designers.formSection')}</h2>
    <div className="bs-options">
      <RadioGroup id="opt-selection" label={t('options.designers.selection')} k="selectionBehavior" value={s.selectionBehavior} put={put}
        opts={[['partial', 'opt-select-partial', t('options.designers.partial')], ['full', 'opt-select-full', t('options.designers.full')]]} />
      <label className="bs-inline">
        <span>{t('customize.formTemplate')}</span>
        <input type="text" data-testid="opt-form-template" {...formTemplate} />
      </label>
      <label className="bs-inline">
        <span>{t('customize.reportTemplate')}</span>
        <input type="text" data-testid="opt-report-template" {...reportTemplate} />
      </label>
      <p className="muted">{t('customize.templateNote')}</p>
    </div>
    <h2>{t('customize.errorSection')}</h2>
    <div className="bs-options">
      <BoxRow k="errorChecking" testid="opt-err-enable" label={t('customize.errorEnable')} s={s} put={put} />
      <div className="bs-indent">
        <BoxRow disabled={!s.errorChecking} k="errorUnassociated" testid="opt-err-unassociated" label={t('customize.errorUnassociated')} s={s} put={put} />
        <BoxRow disabled={!s.errorChecking} k="errorNewLabels" testid="opt-err-newlabels" label={t('customize.errorNewLabels')} s={s} put={put} />
        <BoxRow disabled={!s.errorChecking} k="errorProperties" testid="opt-err-properties" label={t('customize.errorProperties')} s={s} put={put} />
        <BoxRow disabled={!s.errorChecking} k="errorReport" testid="opt-err-report" label={t('customize.errorReport')} s={s} put={put} />
        <BoxRow disabled={!s.errorChecking} k="errorShortcut" testid="opt-err-shortcut" label={t('customize.errorShortcut')} s={s} put={put} />
      </div>
      <label className="bs-inline">
        <span>{t('customize.errorColor')}</span>
        <input type="color" data-testid="opt-err-color" disabled={!s.errorChecking} value={s.errorColor} onChange={(e) => put('errorColor', e.target.value)} />
      </label>
    </div>
  </>);
}

/** Quick Access Toolbar: the commands on it, in order; the ones that can still be added. Saved at once; the toolbar follows the broadcast. */
function QuickAccess({ s }: { s: Settings }) {
  const { t } = useTranslation();
  const showError = useErrorDialog();
  const choices = quickAccessChoices();
  const [pick, setPick] = useState('');
  const [sel, setSel] = useState('');
  const list = s.quickAccess.filter((id) => choices.has(id));
  const write = (next: string[]) => { api.app.setSetting('quickAccess', next).catch((e: unknown) => void showError(e)); };
  const move = (d: -1 | 1) => {
    const i = list.indexOf(sel), j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j]!, next[i]!];
    write(next);
  };
  const addable = [...choices.keys()].filter((id) => !list.includes(id)).map((id) => [id, t(choices.get(id)!.labelKey)] as const).sort((a, b) => a[1].localeCompare(b[1]));
  return (<>
    <p className="bs-opthead">{t('options.qat.header')}</p>
    <div className="bs-options">
      <label>
        <span>{t('options.qat.choose')}</span>
        <select data-testid="opt-qat-pick" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="" />
          {addable.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <div className="bs-icon-row">
        <button type="button" className="btn btn-sm" data-testid="opt-qat-add" disabled={!pick || list.length >= QAT_MAX} onClick={() => { write([...list, pick]); setPick(''); }}>{t('options.qat.add')}</button>
        <button type="button" className="btn btn-sm" data-testid="opt-qat-remove" disabled={!sel} onClick={() => { write(list.filter((id) => id !== sel)); setSel(''); }}>{t('options.qat.remove')}</button>
        <button type="button" className="btn btn-sm" data-testid="opt-qat-up" disabled={!sel || list.indexOf(sel) <= 0} onClick={() => move(-1)}>{t('options.qat.up')}</button>
        <button type="button" className="btn btn-sm" data-testid="opt-qat-down" disabled={!sel || list.indexOf(sel) === list.length - 1} onClick={() => move(1)}>{t('options.qat.down')}</button>
        <button type="button" className="btn btn-sm" data-testid="opt-qat-reset" onClick={() => { write(DEFAULT_QAT); setSel(''); }}>{t('options.qat.reset')}</button>
      </div>
      {list.length >= QAT_MAX && <p className="muted" role="status" data-testid="opt-qat-full">{t('options.qat.full')}</p>}
      <div className="bs-field" role="listbox" aria-label={t('options.qat.current')} data-testid="opt-qat-list">
        {list.map((id) => (
          <button key={id} type="button" role="option" aria-selected={id === sel} data-testid={`opt-qat-item-${id}`} className={`bs-item${id === sel ? ' is-active' : ''}`}
            onClick={() => setSel(id)}>{t(choices.get(id)!.labelKey)}</button>
        ))}
      </div>
    </div>
  </>);
}
const DEFAULT_QAT = ['save', 'undo', 'redo'];
const QAT_MAX = 30;   // settings.ts's bound: a toolbar of more commands would not fit the window's width

type RibSel = { k: 'tab'; tab: string } | { k: 'group'; tab: string; group: string } | { k: 'cmd'; tab: string; group: string; cmd: string };
const swap = <T,>(a: T[], i: number, d: -1 | 1): T[] => { const j = i + d; if (i < 0 || j < 0 || j >= a.length) return a; const n = [...a]; [n[i], n[j]] = [n[j]!, n[i]!]; return n; };
/** Customize Ribbon: show or hide the main tabs, reorder and rename them, custom tabs and groups holding delivered commands. Saved at once. */
function CustomizeRibbon({ s }: { s: Settings }) {
  const { t } = useTranslation();
  const showError = useErrorDialog();
  const choices = quickAccessChoices();
  const c = s.ribbonCustom;
  const tabs = mainTabsForOptions(c);
  const [sel, setSel] = useState<RibSel | null>(null);
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const write = (next: RibbonCustom) => { api.app.setSetting('ribbonCustom', next).catch((e: unknown) => void showError(e)); };
  const nextId = (p: 'c' | 'g') => `${p}${1 + Math.max(0, ...[...c.tabs.flatMap((x) => [x.id, ...x.groups.map((g) => g.id)]), ...Object.values(c.groups ?? {}).flat().map((g) => g.id)].filter((id) => id.startsWith(p)).map((id) => Number(id.slice(1))))}`;
  const labelOf = (x: { id: string; labelKey: string; label?: string }) => x.label ?? t(x.labelKey);
  const customTab = sel ? c.tabs.find((x) => x.id === sel.tab) : undefined;
  const mapTab = (f: (x: RibbonCustom['tabs'][number]) => RibbonCustom['tabs'][number]) => write({ ...c, tabs: c.tabs.map((x) => (x.id === sel?.tab ? f(x) : x)) });
  // the custom groups of the selected tab: a custom tab's own, or those added to a built-in (main or tool) tab
  const groupsOf = (tab: string) => c.tabs.find((x) => x.id === tab)?.groups ?? c.groups?.[tab] ?? [];
  const mapGroups = (f: (g: CustomGroup[]) => CustomGroup[]) => {
    if (!sel) return;
    if (customTab) mapTab((x) => ({ ...x, groups: f(x.groups) }));
    else write({ ...c, groups: { ...c.groups, [sel.tab]: f(c.groups?.[sel.tab] ?? []) } });
  };
  const customGroup = sel && sel.k !== 'tab' ? groupsOf(sel.tab).find((g) => g.id === sel.group) : undefined;   // none: a built-in group
  const ids = tabs.map((x) => x.id);
  const groupId = sel?.k === 'tab' ? groupsOf(sel.tab)[0]?.id : customGroup?.id;
  const add = (id = pick) => {
    if (!id || !groupId) return;
    mapGroups((gs) => gs.map((g) => (g.id === groupId && g.commands.length < 40 && !g.commands.includes(id) ? { ...g, commands: [...g.commands, id] } : g)));
    setPick('');
  };
  const remove = () => {
    if (!sel) return;
    if (sel.k === 'tab') write({ ...c, tabs: c.tabs.filter((x) => x.id !== sel.tab), order: c.order.filter((x) => x !== sel.tab), hidden: c.hidden.filter((x) => x !== sel.tab) });
    else if (sel.k === 'group') mapGroups((gs) => gs.filter((g) => g.id !== sel.group));
    else mapGroups((gs) => gs.map((g) => (g.id === sel.group ? { ...g, commands: g.commands.filter((m) => m !== sel.cmd) } : g)));
    setSel(null);
  };
  const move = (d: -1 | 1) => {
    if (!sel) return;
    if (sel.k === 'tab') write({ ...c, order: swap(ids, ids.indexOf(sel.tab), d) });
    else if (sel.k === 'group') mapGroups((gs) => swap(gs, gs.findIndex((g) => g.id === sel.group), d));
    else mapGroups((gs) => gs.map((g) => (g.id === sel.group ? { ...g, commands: swap(g.commands, g.commands.indexOf(sel.cmd), d) } : g)));
  };
  const rename = () => {
    const label = name.trim();
    if (!sel || sel.k === 'cmd' || !label) return;
    if (sel.k === 'group' && customGroup) mapGroups((gs) => gs.map((g) => (g.id === sel.group ? { ...g, label } : g)));
    else if (sel.k === 'group') write({ ...c, groupNames: { ...c.groupNames, [`${sel.tab}.${sel.group}`]: label } });
    else if (customTab) mapTab((x) => ({ ...x, label }));
    else write({ ...c, names: { ...c.names, [sel.tab]: label } });
    setName('');
  };
  const newTab = () => {
    const tab = { id: nextId('c'), label: t('customize.newTab'), groups: [{ id: nextId('g'), label: t('customize.newGroup'), commands: [] as string[] }] };
    write({ ...c, tabs: [...c.tabs, tab], order: [...ids, tab.id] });
    setSel({ k: 'tab', tab: tab.id });
  };
  const newGroup = () => {
    if (!sel || groupsOf(sel.tab).length >= 10) return;
    const id = nextId('g');
    mapGroups((gs) => [...gs, { id, label: t('customize.newGroup'), commands: [] }]);
    setSel({ k: 'group', tab: sel.tab, group: id });
  };
  const movable = !!sel && (sel.k === 'tab' ? ids.includes(sel.tab) : sel.k === 'cmd' || !!customGroup);
  const addable = [...choices.keys()].map((id) => [id, t(choices.get(id)!.labelKey)] as const).sort((a, b) => a[1].localeCompare(b[1]));
  const firstTree = `opt-rib-tab-${tabs[0]?.id}`;
  const places = commandPlaces((k) => t(k));
  const row = (testid: string, on: boolean, indent: number, text: string, onClick: () => void, Icon?: LucideIcon) => (
    <button key={testid} type="button" role="treeitem" aria-selected={on} tabIndex={on || (!sel && testid === firstTree) ? 0 : -1} data-testid={testid} className={`bs-rib-row${on ? ' is-active' : ''}`} style={{ paddingLeft: 6 + indent * 22 }} onClick={onClick}>{Icon && <Icon className="ic" aria-hidden />}{text}</button>
  );
  // a tab, its built-in groups (renamable), then its custom groups and their commands
  const tabBlock = (x: { id: string; labelKey: string; label?: string }, check?: ReactNode) => (<div key={x.id}>
    <div className="bs-rib-tab">
      {check}
      {row(`opt-rib-tab-${x.id}`, sel?.k === 'tab' && sel.tab === x.id, 0, labelOf(x), () => setSel({ k: 'tab', tab: x.id }))}
    </div>
    {builtInGroups(x.id).map((g) => row(`opt-rib-bgroup-${x.id}-${g.id}`, sel?.k === 'group' && sel.tab === x.id && sel.group === g.id, 1,
      c.groupNames?.[`${x.id}.${g.id}`] ?? t(g.labelKey), () => setSel({ k: 'group', tab: x.id, group: g.id })))}
    {groupsOf(x.id).map((g) => (<div key={g.id}>
      {row(`opt-rib-group-${g.id}`, sel?.k === 'group' && sel.group === g.id, 1, g.label, () => setSel({ k: 'group', tab: x.id, group: g.id }))}
      {g.commands.map((m) => row(`opt-rib-cmd-${g.id}-${m}`, sel?.k === 'cmd' && sel.group === g.id && sel.cmd === m, 2, choices.has(m) ? t(choices.get(m)!.labelKey) : m,
        () => setSel({ k: 'cmd', tab: x.id, group: g.id, cmd: m }), choices.get(m)?.icon))}
    </div>))}
  </div>);
  /** Roving selection: Arrow Up/Down, Home, End move the focus to another row of the list or tree and select it. */
  const rovingKeys = (e: KeyboardEvent<HTMLElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.bs-rib-row')];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : -1;
    if (i < 0 || to < 0 || to >= rows.length) return;
    e.preventDefault();
    rows[to]!.focus();
    rows[to]!.click();
  };
  const key = (k: string) => { const x = accessKey(t(k)); return <>{x.before}{x.key && <u>{x.key}</u>}{x.after}</>; };
  const info = (text: string) => <Info className="ic ic-sm bs-rib-info" aria-label={text} role="img"><title>{text}</title></Info>;
  return (<>
    <p className="bs-opthead bs-rib-heading"><LayoutPanelTop className="ic ic-lg" aria-hidden />{t('customize.heading')}</p>
    <div className="bs-rib">
      <div className="bs-rib-col">
        <label htmlFor="opt-rib-cat" className="bs-rib-label"><span>{key('customize.btn.chooseFrom')}</span>{info(t('customize.commandsInfo'))}</label>
        <select id="opt-rib-cat" disabled><option>{t('customize.allCommands')}</option></select>
        <div className="bs-rib-list" role="listbox" aria-label={t('customize.allCommands')} data-testid="opt-rib-pick" onKeyDown={rovingKeys}>
          {addable.map(([id, label], i) => { const Icon = choices.get(id)!.icon; const where = places.get(id); const place = where ? `${where.group} (${where.tab})` : undefined; return (
            <button key={id} type="button" role="option" aria-selected={id === pick} aria-description={place} title={place ? `${label} - ${place}` : label} tabIndex={id === pick || (!pick && i === 0) ? 0 : -1}
              data-testid={`opt-rib-pick-${id}`} className={`bs-rib-row${id === pick ? ' is-active' : ''}`}
              onClick={() => setPick(id)} onDoubleClick={() => add(id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); add(id); } }}><Icon className="ic" aria-hidden />{label}</button>); })}
        </div>
      </div>
      <div className="bs-rib-mid">
        <button type="button" className="btn btn-sm" data-testid="opt-rib-add" disabled={!pick || !groupId} onClick={() => add()}>{key('customize.btn.add')}</button>
        <button type="button" className="btn btn-sm" data-testid="opt-rib-remove" disabled={!sel || (sel.k === 'tab' && !customTab) || (sel.k === 'group' && !customGroup)} onClick={remove}>{key('customize.btn.remove')}</button>
      </div>
      <div className="bs-rib-col">
        <label htmlFor="opt-rib-view" className="bs-rib-label"><span>{key('customize.btn.customizeRibbon')}</span>{info(t('customize.ribbonNote'))}</label>
        <select id="opt-rib-view" disabled><option>{t('customize.mainTabs')}</option></select>
        <div className="bs-rib-tree" role="tree" aria-label={t('customize.ribbonTabs')} data-testid="opt-rib-list" onKeyDown={rovingKeys}>
          <div role="group" aria-label={t('customize.mainTabs')}>
          <p className="bs-rib-treehead" aria-hidden>{t('customize.mainTabs')}</p>
          {tabs.map((x) => {
            const shown = x.id === 'home' || !c.hidden.includes(x.id);
            return tabBlock(x, (<input type="checkbox" data-testid={`opt-rib-show-${x.id}`} checked={shown} disabled={x.id === 'home'}
              aria-label={t('customize.show', { name: labelOf(x) })} onChange={() => write({ ...c, hidden: shown ? [...c.hidden, x.id] : c.hidden.filter((h) => h !== x.id) })} />));
          })}
          </div>
          <div role="group" aria-label={t('customize.toolTabs')}>
          <p className="bs-rib-treehead" aria-hidden>{t('customize.toolTabs')}</p>
          {toolTabsForOptions(c).map((x) => tabBlock(x))}
          </div>
        </div>
        <div className="bs-rib-btns">
          <button type="button" className="btn btn-sm" data-testid="opt-rib-newtab" disabled={c.tabs.length >= 10} onClick={newTab}>{key('customize.btn.newTab')}</button>
          <button type="button" className="btn btn-sm" data-testid="opt-rib-newgroup" disabled={!sel} onClick={newGroup}>{key('customize.btn.newGroup')}</button>
          <input type="text" data-testid="opt-rib-name" aria-label={t('customize.rename')} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          <button type="button" className="btn btn-sm" data-testid="opt-rib-rename" disabled={!sel || sel.k === 'cmd' || !name.trim()} onClick={rename}>{key('customize.btn.rename')}</button>
        </div>
        <div className="bs-rib-btns">
          <span>{t('customize.customizations')}</span>
          <button type="button" className="btn btn-sm" data-testid="opt-rib-reset" onClick={() => { write(NO_RIBBON_CUSTOM); setSel(null); }}>{key('customize.btn.reset')}</button>
          <button type="button" className="btn btn-sm" data-testid="opt-rib-importexport" disabled title={t('ribbon.planned.later')}>{key('customize.btn.importExport')}</button>
        </div>
      </div>
      <div className="bs-rib-move">
        <button type="button" className="btn btn-sm" data-testid="opt-rib-up" aria-label={t('options.qat.up')} title={t('options.qat.up')} disabled={!movable} onClick={() => move(-1)}><ChevronUp className="ic" aria-hidden /></button>
        <button type="button" className="btn btn-sm" data-testid="opt-rib-down" aria-label={t('options.qat.down')} title={t('options.qat.down')} disabled={!movable} onClick={() => move(1)}><ChevronDown className="ic" aria-hidden /></button>
      </div>
    </div>
  </>);
}

/** Trust Center: trusted locations (the administrator's, read only, then this user's, editable: workstation settings) and the approvals. */
function TrustCenter({ s: stored }: { s: Settings }) {
  const { t } = useTranslation();
  const showError = useErrorDialog();
  const { s, put } = useLocal(stored);
  const [info, setInfo] = useState<TrustInfo | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [refused, setRefused] = useState(false);
  useEffect(() => { api.app.trust().then(setInfo).catch((e: unknown) => void showError(e)); }, [showError]);
  const own = s.trustedLocations;
  const cur = sel === null ? undefined : own[sel];
  const putOwn = (list: TrustedLocation[]) => { setRefused(false); put('trustedLocations', list); };
  const edit = (patch: Partial<TrustedLocation>) => putOwn(own.map((l, i) => (i === sel ? { ...l, ...patch } : l)));
  const add = async () => {
    const dir = await api.app.pickFolder();
    if (!dir || own.some((l) => l.path === dir)) return;
    if (!s.trustNetwork && /^[\\/]{2}[^?.]/.test(dir)) { setRefused(true); return; }
    putOwn([...own, { path: dir, subfolders: false, description: '' }]);
    setSel(own.length);
  };
  return (<>
    <p className="bs-opthead">{t('options.trust.header')}</p>
    {info && (<>
      <h2>{t('options.trust.locations')}</h2>
      <div className="bs-options" data-testid="opt-trust-locations">
        <ul>
          {info.folders.map((f) => <li key={f.path} data-testid="opt-trust-folder">{f.path}{f.subfolders ? ` (${t('options.trust.subfolders')})` : ''} <span className="muted">- {t('options.trust.admin')}</span></li>)}
        </ul>
        {info.folders.length === 0 && own.length === 0 && <p data-testid="opt-trust-none">{t('options.trust.none')}</p>}
        <div className="bs-field" role="listbox" aria-label={t('options.trust.locations')} data-testid="opt-trust-own">
          {own.map((l, i) => (
            <button key={l.path} type="button" role="option" aria-selected={i === sel} data-testid="opt-trust-own-item" className={`bs-item${i === sel ? ' is-active' : ''}`}
              onClick={() => setSel(i)}>{l.path}{l.subfolders ? ` (${t('options.trust.subfolders')})` : ''}{l.description ? ` - ${l.description}` : ''}</button>
          ))}
        </div>
        <div className="bs-icon-row">
          <button type="button" className="btn btn-sm" data-testid="opt-trust-add" onClick={() => void add().catch((e: unknown) => void showError(e))}>{t('options.trust.add')}</button>
          <button type="button" className="btn btn-sm" data-testid="opt-trust-remove" disabled={!cur}
            onClick={() => { putOwn(own.filter((_, i) => i !== sel)); setSel(null); }}>{t('options.trust.remove')}</button>
        </div>
        {refused && <p role="alert" data-testid="opt-trust-refused">{t('options.trust.networkRefused')}</p>}
        {cur && (<>
          <label className="bs-check"><input type="checkbox" data-testid="opt-trust-sub" checked={cur.subfolders} onChange={(e) => edit({ subfolders: e.target.checked })} />
            <span>{t('options.trust.subfoldersAlso')}</span></label>
          <label><span>{t('options.trust.description')}</span>
            <input type="text" data-testid="opt-trust-desc" maxLength={255} key={cur.path} defaultValue={cur.description} onBlur={(e) => { if (e.target.value !== cur.description) edit({ description: e.target.value }); }} /></label>
        </>)}
        <label className="bs-check"><input type="checkbox" data-testid="opt-trust-network" checked={s.trustNetwork} onChange={(e) => { setRefused(false); put('trustNetwork', e.target.checked); }} />
          <span>{t('options.trust.network')}</span></label>
      </div>
      <h2>{t('options.trust.approvalsTitle')}</h2>
      <div className="bs-options">
        <p data-testid="opt-trust-approvals">{t('options.trust.approvals', { count: info.approvals })}</p>
        <div className="bs-icon-row">
          <button type="button" className="btn btn-sm" data-testid="opt-trust-clear" disabled={info.approvals === 0}
            onClick={() => void api.app.clearApprovals().then(setInfo).catch((e: unknown) => void showError(e))}>{t('options.trust.clear')}</button>
        </div>
      </div>
    </>)}
  </>);
}

/** « Cette base de données » (four-digit year): the open base's value and its writer; null where « Base de données active » is not offered. */
export type ThisDb = { value: boolean; onChange(v: boolean): void };

export function OptionsPage(p: { settings: Settings | null; currentDb: ReactNode | null; thisDb: ThisDb | null; designers: boolean; cat: OptionsCategory; onCat(c: OptionsCategory): void }) {
  const { t } = useTranslation();
  const cats: OptionsCategory[] = ['general', ...(p.currentDb ? ['currentDb' as const] : []), 'datasheet', ...(p.designers ? ['designers' as const] : []), 'client', 'quickAccess', 'ribbon', 'trust'];
  const cat = cats.includes(p.cat) ? p.cat : 'general';   // the base closed while « Base de données active » was shown
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const to = e.key === 'Home' ? cats[0] : e.key === 'End' ? cats[cats.length - 1] : step ? cats[(cats.indexOf(cat) + step + cats.length) % cats.length] : null;
    if (!to) return;
    e.preventDefault();
    p.onCat(to);
    document.getElementById(`opt-cat-${to}`)?.focus();
  };
  return (
    <section className="bs-panel bs-optpage">
      <h1>{t('backstage.optionsTitle')}</h1>
      <div className="bs-optbody">
        <div className="bs-optcats" role="tablist" aria-orientation="vertical" aria-label={t('backstage.optionsTitle')} onKeyDown={onKey}>
          {cats.map((c) => (
            <button key={c} type="button" role="tab" id={`opt-cat-${c}`} data-testid={`opt-cat-${c}`} aria-selected={c === cat}
              aria-controls="opt-panel" tabIndex={c === cat ? 0 : -1} className={`bs-item${c === cat ? ' is-active' : ''}`} onClick={() => p.onCat(c)}>
              {t(`options.cat.${c}`)}
            </button>
          ))}
        </div>
        <div className="bs-optpanel" role="tabpanel" id="opt-panel" data-testid="opt-panel" aria-labelledby={`opt-cat-${cat}`}>
          {cat === 'currentDb' ? p.currentDb : cat === 'trust' ? p.settings ? <TrustCenter s={p.settings} /> : null : cat === 'ribbon' && p.settings ? <CustomizeRibbon s={p.settings} /> : p.settings && (cat === 'quickAccess' ? <QuickAccess s={p.settings} /> : cat === 'general' ? <General s={p.settings} /> : cat === 'datasheet' ? <Datasheet stored={p.settings} /> : cat === 'designers' ? <Designers stored={p.settings} /> : <Client s={p.settings} thisDb={p.thisDb} designers={p.designers} />)}
        </div>
      </div>
    </section>
  );
}
