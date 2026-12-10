// Onglets de documents ; la vue de chacun vient du registre documentViews (type + mode).
import { AppWindow, FileCode2, FileSearch, Filter, FileText, Network, Table, X, Zap, type LucideIcon } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { isServerKind, type TableSummary } from '../../shared/api';
import { hosted, isPopup, type AppState, type DocKind, type DocTab } from '../state/app-state';
import { docTabId, showsKind } from './doc-tab-ids';
import { GuardedDocumentView } from './document-views';
import { inertRef, setModalTabSlot, useModalTab } from './modal-tab';
import type { AppDispatch, NavMenuContext, NavMenuItem } from './nav-menu';
import { NavMenu } from './NavMenu';
import { TAB_MENU_ITEMS, VIEW_IDS, tabMenuCommand, tabMenuGroups } from './doc-tab-menu';
import { commandEnabledNow, commandState, commandsVersion, runCommand, subscribeCommands } from './ribbon-model';

/** designOpen: another tab has this table in Design view (Table Fields then refuses to edit its fields).
 *  link: a linked table's Design view, its source (C1 R8): the view is read-only. */
export interface DocViewProps { tab: DocTab; active: boolean; /** Overlapping windows: a window behind another is still drawn (shell-V01); a tab behind the front one is not. */ drawn?: boolean; readOnly: boolean; dispatch: AppDispatch; designOpen?: boolean; tabs?: DocTab[]; link?: TableSummary['link'] }

export const DOC_ICONS: Record<DocKind, LucideIcon> = {
  table: Table,
  query: FileSearch,
  form: AppWindow,
  report: FileText,
  relations: Network,
  macro: Zap,
  module: FileCode2,
  filter: Filter,
};

/** showTabs false (O1 R7): no strip of document tabs, but a Query Builder's own tab; the front document is shown alone.
 *  formIcon: the base's icon on form and report tabs (a data URL, O1 R10); null: their own. */
interface Props { state: AppState; readOnly: boolean; linkOf(tab: DocTab): TableSummary['link']; dispatch: AppDispatch; onClose(tab: DocTab): void; onCloseAll(): void; showTabs: boolean; formIcon: string | null; runMode: boolean; shortcutMenus: boolean }

export function DocumentTabs({ state, readOnly, linkOf, dispatch, onClose, onCloseAll, showTabs, formIcon, runMode, shortcutMenus }: Props) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);   // the tab menu (right-click, Shift+F10)
  const modalTab = useModalTab();   // a Query Builder: its tab is the only one that answers until it closes
  const tabs = state.tabs.filter(hosted);   // a dialog form is shown by DialogHost (R12), a pop-up by PopupHost: not as tabs
  const front = frontTabId(state);
  if (!tabs.length) {
    return <main className="docs card"><div className="doc-empty muted">{t('nav.openHint')}</div></main>;
  }
  return (
    <main className="docs card">
      {(showTabs || modalTab) && <div className="dtabs" role="tablist">
        {showTabs && tabs.map((x) => {
          const active = !modalTab && x.id === front;
          const Icon = DOC_ICONS[x.kind];
          const kind = t(`tabs.kind.${x.kind}`);
          const tid = docTabId(x);
          // The Relations window is one per base, titled in the interface language.
          const label = x.kind === 'relations' ? t('relations.title') : x.name;
          return (
            <div key={x.id} className={`dtab${active ? ' is-active' : ''}`} ref={inertRef(!!modalTab)}
              onAuxClick={(e) => { if (e.button === 1) onClose(x); }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!shortcutMenus) return;   // Use Shortcut Menus off
                const r = e.currentTarget.getBoundingClientRect();   // Shift+F10 gives 0,0
                const at = { x: e.clientX || r.left + 24, y: e.clientY || r.bottom };
                void (async () => { // the menu is the front document's, as Access: it opens once the tab is front (a refused activation opens none)
                  if (!active) { if ((await dispatch({ type: 'activate', id: x.id })) === false) return; await new Promise((res) => setTimeout(res)); }   // one tick: the ribbon follows
                  setMenu({ id: x.id, ...at });
                })();
              }}>
              <button role="tab" aria-selected={active} aria-controls={`doc-${x.id}`} data-testid={`doc-tab-${tid}`} className="dtab-btn"
                onClick={() => dispatch({ type: 'activate', id: x.id })}>
                {formIcon && (x.kind === 'form' || x.kind === 'report') ? <img className="ic" src={formIcon} alt="" width={16} height={16} /> : <Icon className="ic" aria-hidden />}{label}{showsKind(x.kind) && <span className="sr-only"> ({kind})</span>}
                {x.dirty && <><span className="dtab-dirty" aria-hidden>•</span><span className="sr-only">{t('tabs.unsaved')}</span></>}
              </button>
              <button className="x" data-testid={`doc-tab-close-${tid}`} aria-label={showsKind(x.kind) ? t('tabs.close', { name: label, kind }) : t('tabs.closeWindow', { name: label })}
                title={t('backstage.close')} onClick={() => onClose(x)}>
                <X className="ic ic-sm" aria-hidden />
              </button>
            </div>
          );
        })}
        {modalTab && (
          <div className="dtab is-active">
            <button role="tab" aria-selected id={`${modalTab.testId}-tab`} aria-controls={`${modalTab.testId}-panel`} data-testid={`${modalTab.testId}-tab`} className="dtab-btn">
              <FileSearch className="ic" aria-hidden />{modalLabel(state, t)} : {t(modalTab.labelKey)}
            </button>
            <button className="x" data-testid={`${modalTab.testId}-tab-close`} title={t('backstage.close')} aria-label={t('backstage.close')}
              onClick={() => modalTab.onRequestClose()}>
              <X className="ic ic-sm" aria-hidden />
            </button>
          </div>
        )}
      </div>}
      {menu && menu.id === front && tabs.find((x) => x.id === menu.id) && (
        <TabMenu tab={tabs.find((x) => x.id === menu.id)!} x={menu.x} y={menu.y} runMode={runMode} onExit={() => setMenu(null)}
          onCloseTab={onClose} onCloseAll={onCloseAll} />
      )}
      {modalTab && (
        // aria-modal: the designers' keys stand back, as for a dialog (the shell's shortcuts serve the tab: dialogInFront)
        <section ref={setModalTabSlot} id={`${modalTab.testId}-panel`} role="dialog" aria-modal="true" aria-labelledby={`${modalTab.testId}-tab`} className="doc modal-tab-panel" />
      )}
      {tabs.map((x) => {
        const link = linkOf(x);
        // every document stays mounted (pending edits survive a tab switch); only the active one is shown. Under a dialog its
        // opener stays active: its dialog closing is no coming back to it (no reading again under a macro's SetValue that follows)
        return (
          <section key={x.id} id={`doc-${x.id}`} role={showTabs ? 'tabpanel' : undefined} className="doc" hidden={!!modalTab || x.id !== front}>
            <GuardedDocumentView tab={x} active={x.id === front} readOnly={readOnly || (!!link && !isServerKind(link.kind))} link={link} dispatch={dispatch} tabs={state.tabs}
              designOpen={state.tabs.some((o) => o.id !== x.id && o.kind === 'table' && o.name === x.name && o.mode === 'design')} />
          </section>
        );
      })}
    </main>
  );
}

/** The tab shown in front: the active one, or under a dialog form the tab that opened the first dialog (R12). */
export function frontTabId(state: AppState): string | null {
  let tab = state.tabs.find((x) => x.id === state.activeId);
  while (tab && (tab.dialog || isPopup(tab))) { const opener = tab.openerId; tab = state.tabs.find((x) => x.id === opener); }
  return tab?.id ?? null;
}

/** The name of the document that opened the Query Builder (the active one), as its tab shows it. */
export function modalLabel(state: AppState, t: (k: string) => string): string {
  const tab = state.tabs.find((x) => x.id === state.activeId);
  return !tab ? '' : tab.kind === 'relations' ? t('relations.title') : tab.name;
}

/** The menu of a document tab: its items run as the ribbon's commands on that tab, which the right-click activated
 *  (it opens once the tab is front; Overlapping Windows has no tab strip, so no tab menu). Save is on when there is something to save. */
function TabMenu({ tab, x, y, runMode, onExit, onCloseTab, onCloseAll }: {
  tab: DocTab; x: number; y: number; runMode: boolean; onExit(): void; onCloseTab(t: DocTab): void; onCloseAll(): void;
}) {
  useSyncExternalStore(subscribeCommands, commandsVersion);   // the ribbon's state follows the activation
  useEffect(() => { // the activated document's view may take the focus: the menu takes it back, its keys keep working
    const back = (e: FocusEvent) => {
      const menu = document.querySelector<HTMLElement>('[data-testid="tab-menu"]');
      if ((e.target as Element | null)?.closest?.('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')) return;   // a dialog opened meanwhile keeps its focus
      if (menu && !menu.contains(e.target as Node)) menu.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();
    };
    document.addEventListener('focusin', back);
    return () => document.removeEventListener('focusin', back);
  }, []);
  const groups = tabMenuGroups(tab.kind, { runMode, refused: VIEW_IDS.filter((v) => commandState(v)?.enabled === false) }).map((g) => g.map((id, order): NavMenuItem => ({
    id, group: 'open', order, ...TAB_MENU_ITEMS[id],
    enabled: () => { const c = tabMenuCommand(id); return !c || (commandEnabledNow(c) && (id !== 'save' || tab.dirty || !!tab.isNew)); },
    run: () => { if (id === 'close') onCloseTab(tab); else if (id === 'closeAll') onCloseAll(); else runCommand(tabMenuCommand(id)!); },
  })));
  return <NavMenu ctx={{} as NavMenuContext} groups={groups} testId="tab-menu" x={x} y={y} onClose={onExit} />;
}
