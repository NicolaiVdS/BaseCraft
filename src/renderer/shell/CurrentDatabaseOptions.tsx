// File › Options › « Base de données active » (B3): the startup options of the open base. Every change saves at once; the title and the
// icon (and its use for forms and reports, O1 R10) apply at once (`onApplied`), the other options at the next opening (R11, the note says so; O2: the shell also publishes every saved option). A read-only base shows it disabled (R13).
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { sameName } from '../../shared/field-types';
import { cleanTitle, isValidIcon, type StartupOptions } from '../../shared/startup';
import { api } from '../bridge';
import { bytesToBase64, iconPng } from './app-icon';
import { accessKey } from './nav-menu';
import { bcErrorCode, useErrorDialog, useModal } from './Modal';
import { SortOrderSelect, useSortOrderName } from './SortOrderSelect';
import type { SortOrderId } from '../../shared/sort-orders';

/** The file the owner picks; what is stored is the 256 px PNG made from it. */
const MAX_ICON_FILE = 5 * 1024 * 1024;

export function CurrentDatabaseOptions(p: { readOnly: boolean; forms: readonly string[]; baseName: string; onApplied(o: StartupOptions): void; onNavigationOptions?(): void }) {
  const { t, i18n } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const [o, setO] = useState<StartupOptions | null>(null);
  const [title, setTitle] = useState('');
  const [listMax, setListMax] = useState('');
  const [zoom, setZoom] = useState('');
  const last = useRef<StartupOptions | null>(null);   // the options as last read or saved: a save sends the whole object
  const queue = useRef<Promise<void>>(Promise.resolve());   // one save at a time: a quick second change builds on the first
  const file = useRef<HTMLInputElement>(null);
  const orderName = useSortOrderName();
  const [order, setOrder] = useState<{ applied: SortOrderId; pending: SortOrderId | null } | null>(null);
  const loadOrder = useCallback(() => api.base.sortOrder().then(setOrder).catch(showError), [showError]);
  useEffect(() => { void loadOrder(); }, [loadOrder]);

  const load = useCallback(() => api.base.startup().then((s) => { last.current = s; setO(s); setTitle(s.appTitle); setListMax(String(s.filterListMax)); setZoom(String(s.defaultZoom)); }).catch(showError), [showError]);
  useEffect(() => { void load(); }, [load]);

  const save = (patch: Partial<StartupOptions>) => {
    setO((cur) => cur && { ...cur, ...patch });   // shown at once, undone by the reload when the save fails
    const applied = p.onApplied;   // the one of the base open now: the shell drops it if the base has changed when the save resolves
    queue.current = queue.current.then(async () => {
      const cur = last.current;
      if (!cur) return;
      const next = { ...cur, ...patch };
      try {
        await api.base.saveStartup(next);
      } catch (e) {
        await showError(e);
        return load();   // what the file holds, not what was asked
      }
      last.current = next;
      applied(next);   // the shell publishes the options (O2) and re-applies the title and icon, if it is still the same base
    }).catch(showError);   // a rejected item never stops the saves after it
  };

  const commitTitle = () => {
    const clean = cleanTitle(title);
    setTitle(clean);
    if (clean !== last.current?.appTitle) save({ appTitle: clean });
  };

  const commitMax = () => {
    const n = Math.round(Number(listMax));
    const v = listMax.trim() === '' || !Number.isFinite(n) ? (last.current?.filterListMax ?? 0) : Math.min(32766, Math.max(0, n));   // unreadable: the stored value again
    setListMax(String(v));
    if (v !== last.current?.filterListMax) save({ filterListMax: v });
  };

  const commitZoom = () => {
    const n = Math.round(Number(zoom));
    const v = zoom.trim() === '' || !Number.isFinite(n) ? (last.current?.defaultZoom ?? 100) : Math.min(300, Math.max(25, n));
    setZoom(String(v));
    if (v !== last.current?.defaultZoom) save({ defaultZoom: v });
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      if (f.size > MAX_ICON_FILE) throw new Error('bc:badIcon');
      const png = bytesToBase64(await iconPng(new Uint8Array(await f.arrayBuffer()), 256));
      if (!isValidIcon(png)) throw new Error('bc:badIcon');
      save({ appIcon: png });
    } catch (e) {
      if (bcErrorCode(e) === 'badIcon') await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'options.db.iconBad', buttons: ['ok'] });
      else await showError(e);
    }
  };
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';   // the same file can be chosen again
    void pick(f);
  };

  // the stored name stays an option when no form has it (renamed, deleted: R8)
  const stored = o?.startupForm ? (p.forms.find((f) => sameName(f, o.startupForm)) ?? o.startupForm) : '';
  const forms = [...new Set([...p.forms, ...(stored ? [stored] : [])])].sort((a, b) => a.localeCompare(b, i18n.language));
  const off = p.readOnly;
  /** A label with its access key underlined (visual only, as in the other Options pages); the `&` is in the translation. */
  const ak = (k: string) => { const x = accessKey(t(`options.db.${k}`)); return <>{x.before}{x.key && <u>{x.key}</u>}{x.after}</>; };
  const colon = i18n.language.startsWith('fr') ? ' :' : ':';

  const box = (testid: string, k: 'statusBar' | 'documentTabs' | 'specialKeys' | 'compactOnClose' | 'datasheetDesign' | 'checkTruncatedNumbers' | 'filterListIndexed' | 'filterListNonIndexed' | 'fullMenus' | 'shortcutMenus' | 'iconForForms' | 'showNavPane' | 'frontEnd' | 'dataFile' | 'trackNameAutoCorrect' | 'performNameAutoCorrect' | 'logNameAutoCorrect' | 'zoomDisabled' | 'layoutView' | 'filterListOdbc',
    label: ReactNode, extra: { disabled?: boolean; help?: string } = {}) => (
    <label className="bs-check">
      <input type="checkbox" data-testid={testid} checked={o![k]} disabled={off || extra.disabled} aria-describedby={extra.help}
        onChange={(e) => save(k === 'trackNameAutoCorrect' && !e.target.checked ? { trackNameAutoCorrect: false, performNameAutoCorrect: false, logNameAutoCorrect: false }
          : k === 'performNameAutoCorrect' && !e.target.checked ? { performNameAutoCorrect: false, logNameAutoCorrect: false } : { [k]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );

  /** An Access option BaseCraft has no use for: shown as Access shows it, greyed, with the reason as a tooltip. */
  const na = (label: ReactNode, why: 'builtIn' | 'missing' | 'sharePoint', kind: 'checkbox' | 'radio' = 'checkbox', checked = false) => (
    <label className="bs-check bs-na" title={t(`options.db.na.${why}`)}>
      <input type={kind} disabled checked={checked} readOnly /><span>{label}</span>
    </label>
  );
  const naSelect = (label: ReactNode, value: string, why: 'missing') => (
    <label title={t(`options.db.na.${why}`)}><span>{label}{colon}</span><select disabled value=""><option value="">{value}</option></select></label>
  );

  return (
    <section data-testid="opt-db">
      <p className="bs-opthead">{t('options.db.header')}</p>
      {o && (<>
        <h2>{t('options.db.application')}</h2>
        <div className="bs-dbsec">
          <label>
            <span>{ak('appTitle')}{colon}</span>
            <input type="text" data-testid="opt-db-title" value={title} disabled={off} onChange={(e) => setTitle(e.target.value)}
              onBlur={commitTitle} onKeyDown={(e) => { if (e.key === 'Enter') commitTitle(); }} />
          </label>
          <div className="bs-row">
            <span>{ak('appIcon')}{colon}</span>
            <div className="bs-icon-row">
              {o.appIcon && <img className="bs-icon-preview" data-testid="opt-db-icon-preview" alt="" width={32} height={32} src={`data:image/png;base64,${o.appIcon}`} />}
              <input ref={file} hidden type="file" accept=".png,.ico,.jpg,.jpeg,.gif,.bmp" data-testid="opt-db-icon-input" disabled={off} onChange={onFile} />
              <button type="button" className="btn btn-sm" data-testid="opt-db-icon-browse" disabled={off} onClick={() => file.current?.click()}>{t('options.db.iconBrowse')}</button>
              <button type="button" className="btn btn-sm" data-testid="opt-db-icon-remove" disabled={off || !o.appIcon} onClick={() => save({ appIcon: '' })}>{t('options.db.iconRemove')}</button>
            </div>
          </div>
          <div className="bs-indent">{box('opt-db-iconforms', 'iconForForms', ak('iconForForms'), { disabled: !o.appIcon })}</div>
          <label>
            <span>{ak('startupForm')}{colon}</span>
            <select data-testid="opt-db-form" value={stored} disabled={off} onChange={(e) => save({ startupForm: e.target.value })}>
              <option value="">{t('options.db.none')}</option>
              {forms.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
          {naSelect(ak('webForm'), t('options.db.none'), 'missing')}
          <div className="bs-field">
            <label className="bs-row">
              <span>{ak('defaultZoom')}{colon}</span>
              <input type="number" min={25} max={300} step={5} data-testid="opt-db-zoom" value={zoom} disabled={off}
                onChange={(e) => setZoom(e.target.value)} onBlur={commitZoom} onKeyDown={(e) => { if (e.key === 'Enter') commitZoom(); }} />
            </label>
            <div className="bs-indent">{box('opt-db-zoom-off', 'zoomDisabled', ak('zoomDisabled'))}</div>
          </div>
          {na(ak('monaco'), 'missing')}
          {box('opt-db-statusbar', 'statusBar', ak('statusBar'))}
          <div className="bs-field" role="group" aria-labelledby="opt-db-docwindow">
            <span id="opt-db-docwindow">{t('options.db.docWindow')}</span>
            <div className="bs-indent">
              <label className="bs-check">
                <input type="radio" name="opt-db-docmode" data-testid="opt-db-overlapping" checked={o.overlappingWindows} disabled={off} onChange={() => save({ overlappingWindows: true })} />
                <span>{ak('docOverlapping')}</span>
              </label>
              <label className="bs-check">
                <input type="radio" name="opt-db-docmode" data-testid="opt-db-tabbed" checked={!o.overlappingWindows} disabled={off} onChange={() => save({ overlappingWindows: false })} />
                <span>{ak('docTabbed')}</span>
              </label>
              <div className="bs-indent">{box('opt-db-doctabs', 'documentTabs', ak('documentTabs'), { disabled: o.overlappingWindows })}</div>
            </div>
          </div>
          <div className="bs-field bs-keys">
            {box('opt-db-specialkeys', 'specialKeys', ak('specialKeys'), { help: 'opt-db-specialkeys-help' })}
            <span className="bs-tip" title={t('options.db.specialKeysHelp')} aria-hidden="true">i</span>
            <span id="opt-db-specialkeys-help" className="sr-only">{t('options.db.specialKeysHelp')}</span>
          </div>
          {box('opt-db-compact', 'compactOnClose', ak('compactOnClose'))}
          {na(ak('personalInfo'), 'missing')}
          {na(ak('themedControls'), 'builtIn', 'checkbox', true)}
          {box('opt-db-layoutview', 'layoutView', ak('layoutView'))}
          {box('opt-db-datasheetdesign', 'datasheetDesign', ak('datasheetDesign'))}
          {box('opt-db-truncated', 'checkTruncatedNumbers', ak('truncated'))}
          <div className="bs-field" role="group" aria-labelledby="opt-db-picfmt">
            <span id="opt-db-picfmt">{t('options.db.pictureFormat')}</span>
            <div className="bs-indent">
              {na(ak('pictureSource'), 'builtIn', 'radio', true)}
              {na(ak('pictureBitmap'), 'missing', 'radio')}
            </div>
          </div>
          {order && (
            <div className="bs-field">
              <SortOrderSelect label={t('options.db.sortOrder')} testid="opt-db-sort-order" value={order.pending ?? order.applied} disabled={off}
                onChange={(id) => void api.base.setSortOrder(id).then(loadOrder).catch(showError)} />
              {order.pending && <span className="muted" data-testid="opt-db-sort-order-pending">{t('options.db.sortOrderPending', { order: orderName(order.pending) })}</span>}
            </div>
          )}
          {box('opt-db-frontend', 'frontEnd', t('options.db.frontEnd'))}
          {box('opt-db-datafile', 'dataFile', t('options.db.dataFile'))}
          <div className="bs-field">
            <label className="bs-check">
              <input type="checkbox" data-testid="opt-db-runmode" checked={o.runMode} disabled={off} aria-describedby="opt-db-runmode-help"
                onChange={(e) => save({ runMode: e.target.checked })} />
              <span>{t('options.db.runMode')}</span>
            </label>
            <span id="opt-db-runmode-help" className="muted">{t('options.db.runModeHelp')}</span>
          </div>
        </div>
        <h2>{t('options.db.navigation')}</h2>
        <div className="bs-dbsec">
          {box('opt-db-navpane', 'showNavPane', ak('showNavPane'))}
          <button className="btn" data-testid="opt-db-navoptions" onClick={p.onNavigationOptions}>{t('nav.pane.options').replace(/&(?=\S)/g, '')}</button>
        </div>
        <h2>{t('options.db.ribbonSection')}</h2>
        <div className="bs-dbsec">
          {naSelect(ak('ribbonName'), '', 'missing')}
          {naSelect(ak('shortcutBar'), t('options.db.default'), 'missing')}
          <label>
            <span>{t('options.db.ribbon')}{colon}</span>
            {/* run mode, or full menus off (which is run mode, O1 R2): the simplified ribbon */}
            <select data-testid="opt-db-ribbon" value={o.runMode || !o.fullMenus ? 'simplified' : o.ribbon} disabled={off || o.runMode || !o.fullMenus}
              onChange={(e) => save({ ribbon: e.target.value === 'simplified' ? 'simplified' : 'full' })}>
              <option value="full">{t('options.db.ribbonFull')}</option>
              <option value="simplified">{t('options.db.ribbonSimplified')}</option>
            </select>
          </label>
          {box('opt-db-fullmenus', 'fullMenus', ak('fullMenus'))}
          {box('opt-db-shortcutmenus', 'shortcutMenus', ak('shortcutMenus'))}
        </div>
        <h2>{t('options.db.autoCorrectSection')}</h2>
        {/* R2: Effectuer needs Suivi, Historique needs Effectuer; unticking a parent stores its children off in the same save. Read at each rename, so not under the next-open note. */}
        <div className="bs-dbsec" data-testid="opt-db-autocorrect">
          {box('opt-db-ac-track', 'trackNameAutoCorrect', ak('track'))}
          {box('opt-db-ac-perform', 'performNameAutoCorrect', ak('perform'), { disabled: !o.trackNameAutoCorrect })}
          {box('opt-db-ac-log', 'logNameAutoCorrect', ak('log'), { disabled: !o.trackNameAutoCorrect || !o.performNameAutoCorrect })}
        </div>
        <h2>{t('options.db.filterSection', { name: p.baseName })}</h2>
        <div className="bs-dbsec">
          <div className="bs-field" role="group" aria-labelledby="opt-db-filter-show">
            <span id="opt-db-filter-show">{t('options.db.filterShow')}</span>
            <div className="bs-indent">
              {box('opt-db-list-indexed', 'filterListIndexed', ak('listIndexed'))}
              {box('opt-db-list-nonindexed', 'filterListNonIndexed', ak('listNonIndexed'))}
              {box('opt-db-list-odbc', 'filterListOdbc', ak('listOdbc'))}
            </div>
          </div>
          <label className="bs-inline">
            <span>{t('options.db.listMax')}</span>
            <input type="number" min={0} max={32766} step={1} data-testid="opt-db-list-max" value={listMax} disabled={off}
              onChange={(e) => setListMax(e.target.value)} onBlur={commitMax} onKeyDown={(e) => { if (e.key === 'Enter') commitMax(); }} />
          </label>
        </div>
        <h2>{t('options.db.cacheSection')}</h2>
        <div className="bs-dbsec">
          {na(ak('cacheFormat'), 'sharePoint', 'checkbox', true)}
          <div className="bs-indent">
            {na(ak('cacheClear'), 'sharePoint')}
            {na(ak('cacheNever'), 'sharePoint')}
          </div>
        </div>
        <h2>{t('options.db.typesSection')}</h2>
        <div className="bs-dbsec">
          {na(ak('bigInt'), 'builtIn')}
          {na(ak('dateTime2'), 'builtIn')}
          <p className="muted" data-testid="opt-db-next-open">{t('options.db.nextOpen')}</p>
        </div>
      </>)}
    </section>
  );
}
