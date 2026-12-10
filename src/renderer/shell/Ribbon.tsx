import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  commandEnabled, commandState, commandsVersion, openPopupOf, ribbonContextKey, runCommand, subscribeCommands, tabAfterContextChange, viewPair,
  quickAccessChoices, setClickedButton, SHORTCUT_KEYS, visibleTabs, type CommandId, type RibbonCommand, type RibbonContext, type RibbonTabId,
} from './ribbon-model';
import { PopupMenu, RibbonPopup } from '../designer/RibbonPopup';
import { api } from '../bridge';
import { currentSettings } from '../settings-store';
import { RibbonBox } from './RibbonBox';
import { altKeyTakers, assignTips, ENGLISH_LETTERS, matchTip, quickAccessTips, tipLabel } from './keytips';
import { dialogInFront } from './modal-tab';
import { peekRibbon, toggleCollapsed, useRibbonHidden } from './ribbon-collapse';

/** Clipboard buttons act on the focused element (a text field, a pane item): a click on them must not take the focus. So do the
 *  rich text buttons (A6): they act on the editor's selection, and its focus is what enables them. */
const KEEP_FOCUS: ReadonlySet<string> = new Set(['cut', 'copy', 'paste', 'bullets', 'numbering', 'indentIncrease', 'indentDecrease', 'textDirection', 'textBold', 'textItalic', 'textUnderline', 'textFontColor', 'textHighlight']);
/** The ScreenTip (the button's title) per the workstation's options: none, or the label with the command's shortcut key. */
function tipOf(label: string, id: string): string | undefined {
  const s = currentSettings();
  if (!s.screenTips) return undefined;
  const key = s.screenTipShortcuts ? SHORTCUT_KEYS[id as CommandId] : undefined;
  return key ? `${label} (${key})` : label;
}
/** Right-click on a ribbon or Quick Access Toolbar button (Access): add it to the toolbar, or remove it. */
const writeQuickAccess = (ids: string[]) => { api.app.setSetting('quickAccess', ids).catch(() => { /* a refused write leaves the toolbar as it was */ }); };
const STACK = 3; // small buttons per column, icon-only buttons per grid column, as in the mockup
const TIP_WIDTH = 280; // .rtip max-width
type Item = RibbonCommand | { size: 'sm' | 'xs'; cmds: RibbonCommand[] };

export function Ribbon({ ctx, onFile }: { ctx: RibbonContext; onFile: () => void }) {
  const { t, i18n } = useTranslation();
  useSyncExternalStore(subscribeCommands, commandsVersion); // re-render when the active document's commands change
  const tabs = visibleTabs(ctx);
  const choices = quickAccessChoices();
  const hidden = useRibbonHidden();
  // C10: a new object kind or mode brings its contextual tab forward; leaving it gives back the tab selected before.
  const key = ribbonContextKey(ctx);
  const [sel, setSel] = useState(() => ({ ...tabAfterContextChange(tabs, { selected: 'home', before: 'home' }), key }));
  if (sel.key !== key) setSel({ ...tabAfterContextChange(tabs, sel), key });
  const current = tabs.find((x) => x.id === sel.selected) ?? tabs[0];

  // Access keys (KeyTips, shell-02): Alt (tapped) or F10 shows a letter on each tab, a tab's letter shows one on each command of it,
  // Escape goes back one level; Alt+<a tab's letter> goes straight to the tab. The letters come from the labels (keytips.ts).
  type Tip = { el: HTMLElement; tip: string; id: string; kind: 'file' | 'tab' | 'cmd' | 'qat' };
  const [kt, setKt] = useState<{ level: 'tabs' | 'cmds'; typed: string } | null>(null);
  const [ktTips, setKtTips] = useState<Tip[]>([]);
  const prefer = i18n.language === 'en' ? ENGLISH_LETTERS : {};
  const en = i18n.getFixedT('en');
  const tabTips = assignTips(tabs.map((x) => ({ id: x.id, label: x.label ?? tipLabel(t(x.labelKey), en(x.labelKey)) })), prefer, ['F']);
  const keyRef = useRef({ tabs, tabTips, select: (_id: RibbonTabId) => {}, onFile, tips: ktTips, kt });
  keyRef.current = { tabs, tabTips, select: (id: RibbonTabId) => select(id), onFile, tips: ktTips, kt };
  // the badges' targets are read from the screen once the level shows: what is drawn and enabled is what has a letter
  useLayoutEffect(() => {
    if (!kt) { setKtTips([]); return; }
    const qat = [...document.querySelectorAll<HTMLElement>('.rqat-btn:not(:disabled)')];
    const qtips = quickAccessTips(qat.length);
    const list: Tip[] = qat.map((el, i) => ({ el, tip: qtips[i]!, id: el.dataset.cmd ?? '', kind: 'qat' as const }));
    if (kt.level === 'tabs') {
      const file = document.querySelector<HTMLElement>('[data-testid="ribbon-tab-file"]');
      if (file && !(file as HTMLButtonElement).disabled) list.push({ el: file, tip: 'F', id: 'file', kind: 'file' });
      for (const x of tabs) { const el = document.querySelector<HTMLElement>(`[data-testid="ribbon-tab-${x.id}"]`); if (el) list.push({ el, tip: tabTips.get(x.id)!, id: x.id, kind: 'tab' }); }
    } else {
      const seen = new Map<string, HTMLElement>();
      for (const el of document.querySelectorAll<HTMLElement>('.rbody [data-cmd]:not(:disabled):not(.is-planned)')) if (el.dataset.cmd && !seen.has(el.dataset.cmd)) seen.set(el.dataset.cmd, el);
      const cmds = [...seen].map(([id, el]) => ({ id, label: tipLabel(el.getAttribute('aria-label') || el.textContent || id, choices.get(id) ? en(choices.get(id)!.labelKey) : id) }));
      const ct = assignTips(cmds, prefer);
      for (const [id, el] of seen) list.push({ el, tip: ct.get(id)!, id, kind: 'cmd' });
    }
    setKtTips(list);
  }, [kt?.level, current.id, i18n.language]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let altAlone = false;
    const mac = navigator.platform.startsWith('Mac');   // Office for Mac has no KeyTips: Option types characters
    const act = (it: Tip | undefined) => {
      const k = keyRef.current;
      if (!it) return;
      if (it.kind === 'tab') { k.select(it.id as RibbonTabId); setKt({ level: 'cmds', typed: '' }); return; }
      setKt(null);
      if (it.kind === 'file') k.onFile(); else it.el.click();
    };
    const onDown = (e: KeyboardEvent) => {
      if (mac || dialogInFront()) { if (e.key === 'Escape') setKt(null); return; }
      const k = keyRef.current;
      if (e.key === 'Alt') { altAlone = !e.repeat && !e.ctrlKey && !e.shiftKey && !mouseDown; return; }
      altAlone = false;
      if (!k.kt) {
        if (e.key === 'F10' && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); setKt({ level: 'tabs', typed: '' }); return; }
        // Alt+<a tab's letter> goes straight to that tab
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^[a-z]$/i.test(e.key) && ![...altKeyTakers].some((f) => f(e))) {
          const id = [...k.tabTips].find(([, tip]) => tip === e.key.toUpperCase())?.[0];
          if (id) { e.preventDefault(); e.stopPropagation(); k.select(id as RibbonTabId); setKt({ level: 'cmds', typed: '' }); }
          else if (e.key.toLowerCase() === 'f' && !(document.querySelector('[data-testid="ribbon-tab-file"]') as HTMLButtonElement | null)?.disabled) { e.preventDefault(); e.stopPropagation(); k.onFile(); }
        }
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setKt(k.kt.level === 'cmds' ? { level: 'tabs', typed: '' } : null); return; }
      if (e.ctrlKey || e.metaKey || e.key.length !== 1 || !/[a-z0-9]/i.test(e.key)) { if (e.key !== 'Shift' && e.key !== 'Control') setKt(null); return; }   // Enter, Tab, arrows: back to the keys' own meaning
      e.preventDefault(); e.stopPropagation();
      const typed = k.kt.typed + e.key;
      const tips = new Map(k.tips.filter((x) => k.kt!.level === 'tabs' ? x.kind !== 'cmd' : x.kind !== 'tab' && x.kind !== 'file').map((x) => [x.id + ':' + x.kind, x.tip] as const));
      const m = matchTip(tips, typed);
      if (m === null) setKt({ ...k.kt, typed: '' });
      else if (m === 'more') setKt({ ...k.kt, typed });
      else act(k.tips.find((x) => x.id + ':' + x.kind === m));
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !altAlone || mac || dialogInFront()) return;
      altAlone = false;
      e.preventDefault();   // the system menu (Windows) must not take the focus
      setKt((cur) => (cur ? null : { level: 'tabs', typed: '' }));
    };
    let mouseDown = false;   // Alt held during a click, then released, shows nothing
    const off = () => { altAlone = false; setKt(null); };
    const down = () => { mouseDown = true; off(); };
    const up = () => { mouseDown = false; };
    window.addEventListener('keydown', onDown, true); window.addEventListener('keyup', onUp, true);
    window.addEventListener('mousedown', down, true); window.addEventListener('mouseup', up, true); window.addEventListener('blur', off);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('mouseup', up, true); window.removeEventListener('keydown', onDown, true); window.removeEventListener('keyup', onUp, true); window.removeEventListener('blur', off); };
  }, []);

  // Placeholders (C11) explain on hover and on keyboard focus which batch delivers them.
  // The tooltip is fixed (the ribbon body scrolls and would clip it) and placed under its button at each render.
  const [tip, setTip] = useState<{ id: CommandId; el: HTMLElement } | null>(null);
  const showTip = (id: CommandId) => (e: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => setTip({ id, el: e.currentTarget });
  const hideTip = () => setTip(null);
  const [qatMenu, setQatMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const onQat = (id: string) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    if (!choices.has(id)) return;   // a command this version does not deliver cannot be on the toolbar
    const r = e.currentTarget.getBoundingClientRect();   // the keyboard's menu key gives 0,0
    setQatMenu({ id, x: e.clientX || r.left, y: e.clientY || r.bottom });
  };
  // Left-aligned with its button; near the window's right edge, right-aligned with it instead (its width follows its text).
  const tipStyle = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const w = document.documentElement.clientWidth;
    return r.left + TIP_WIDTH > w - 4 ? { right: Math.max(4, w - r.right), top: r.bottom + 4 } : { left: Math.max(4, r.left), top: r.bottom + 4 };
  };
  const select = (id: RibbonTabId) => { hideTip(); setSel((s) => ({ ...s, selected: id })); peekRibbon(true); };

  // Groups that do not fit scroll sideways, with an arrow at each edge that has more.
  const body = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = () => {
    const b = body.current;
    if (!b) return;
    const left = b.scrollLeft > 1;
    const right = b.scrollLeft + b.clientWidth < b.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  };
  // a new tab or language changes the content; not after every render (a state update per commit would never settle)
  useLayoutEffect(() => { body.current?.scrollTo({ left: 0 }); measure(); }, [current.id, t]);
  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  const scroll = (dir: 1 | -1) => { const b = body.current; if (b) b.scrollBy({ left: dir * b.clientWidth * 0.8, behavior: 'smooth' }); };

  // Affichage (Access's split button): its main part switches between the object's two main views (viewPair), its caret opens
  // the list of every view shown, the pressed one checked. The list sits in <body>: the ribbon body scrolls and would clip it.
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewSplit = (shown: RibbonCommand[]) => {
    const isOn = (c: RibbonCommand) => commandState(c.id)?.active ?? c.active?.(ctx);
    const [dataView, layoutView] = viewPair(ctx.kind).map((id) => shown.find((c) => c.id === id));
    const target = dataView && layoutView ? (isOn(dataView) ? layoutView : dataView) : shown[0];
    const label = t('ribbon.cmd.viewMenu');
    const Icon = (shown.find(isOn) ?? target).icon;
    return (
      <div key="view-split" className="rsplit" data-testid="ribbon-view-split">
        <button data-testid="cmd-view" data-cmd="view" className="rbtn-lg rsplit-main" title={tipOf(label, 'view')} disabled={!commandEnabled(target.id, ctx)}
          onClick={() => runCommand(target.id)}>
          <Icon className="ic ic-lg" aria-hidden /><span>{label}</span>
        </button>
        <button data-testid="cmd-viewMenu" data-cmd="viewMenu" className="rsplit-menu" aria-label={label} aria-haspopup="menu" aria-expanded={openPopupOf() === 'viewMenu'}
          disabled={!shown.some((c) => commandEnabled(c.id, ctx))} onClick={() => setViewMenuOpen(true)}>
          <ChevronDown aria-hidden />
        </button>
        {viewMenuOpen && createPortal(
          <RibbonPopup anchor="viewMenu" testId="ribbon-view-menu" labelKey="ribbon.cmd.viewMenu" onClose={() => setViewMenuOpen(false)}>
            {shown.map((c) => (
              <button key={c.id} type="button" role="menuitemradio" aria-checked={!!isOn(c)} data-testid={`view-item-${c.id}`}
                disabled={!commandEnabled(c.id, ctx)} onClick={() => { setViewMenuOpen(false); runCommand(c.id); }}>
                <c.icon className="ic" aria-hidden />{t(c.labelKey)}
              </button>
            ))}
          </RibbonPopup>,
          document.body)}
      </div>
    );
  };

  const button = (c: RibbonCommand) => {
    const label = t(c.labelKey);
    const Icon = c.icon;
    const iconOnly = c.size === 'xs';
    // ponytail: a long label (Access's « Compacter et réparer une base de données ») needs a wider large button to stay on two lines;
    // decided by length, the 900 px layout e2e catches a label too long even for that.
    const size = `rbtn-${c.size}${c.size === 'lg' && label.length + (label.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu)?.length ?? 0) >= 18 ? ' rbtn-wide' : ''}`;
    // everything that drops something down (menu, palette, gallery) shows Access's down arrow; a dialog launcher has none. In a large
    // button it follows the label's last word (kept with it), so it is never drawn over the text.
    const caret = c.popup ? <ChevronDown className="rcaret" aria-hidden /> : null;
    const cut = label.lastIndexOf(' ') + 1;
    const text = c.size === 'lg' && caret ? <span>{label.slice(0, cut)}<span className="rlast">{label.slice(cut)}{caret}</span></span> : <span>{label}</span>;
    const content = <><Icon className={c.size === 'lg' ? 'ic ic-lg' : 'ic'} aria-hidden />{!iconOnly && text}{(iconOnly || c.size === 'sm') && caret}</>;
    if (c.planned) {
      const tipId = `rtip-${c.id}`;
      const shown = tip?.id === c.id ? tip.el : null;
      return (
        <Fragment key={c.id}>
          {/* aria-disabled, not disabled: it stays focusable so that its tooltip can be read; it has no action. A small or
              icon-only button may show no label (narrow window), so its tooltip names it (hidden from the description: the name
              is already its aria-label). Escape dismisses it (WCAG 1.4.13). */}
          <button data-testid={`cmd-${c.id}`} data-planned={c.planned} className={`${size} is-planned`} aria-disabled="true"
            aria-label={label} aria-describedby={tipId}
            onMouseEnter={showTip(c.id)} onMouseLeave={hideTip} onFocus={showTip(c.id)} onBlur={hideTip}
            onKeyDown={(e) => { if (e.key === 'Escape') hideTip(); }}>
            {content}
          </button>
          <span role="tooltip" id={tipId} className="rtip" data-testid={`tip-${c.id}`} hidden={!shown}
            style={shown ? tipStyle(shown) : undefined}>
            {c.size !== 'lg' && <b aria-hidden>{label}</b>}{t(`ribbon.planned.${c.planned}`)}
          </span>
        </Fragment>
      );
    }
    const on = commandState(c.id)?.active ?? c.active?.(ctx);
    const enabled = commandEnabled(c.id, ctx);
    if (c.box) {
      return <RibbonBox key={c.id} c={c} label={label} enabled={enabled} title={(!enabled && commandState(c.id)?.tip) || tipOf(label, c.id)} state={commandState(c.id)?.box}
        expanded={openPopupOf() === c.id} onOpen={(e) => { setClickedButton(e.currentTarget); runCommand(c.id); }} />;
    }
    return (
      <button key={c.id} data-testid={`cmd-${c.id}`} data-cmd={c.id} className={`${size}${on ? ' is-on' : ''}`} title={(!enabled && commandState(c.id)?.tip) || tipOf(label, c.id)}
        aria-label={iconOnly ? label : undefined} aria-pressed={c.active ? !!on : undefined} disabled={!enabled}
        aria-haspopup={c.popup === 'dialog' ? 'dialog' : c.popup ? 'menu' : undefined} aria-expanded={c.popup ? openPopupOf() === c.id : undefined}
        onMouseDown={KEEP_FOCUS.has(c.id) ? (e) => e.preventDefault() : undefined}
        onContextMenu={onQat(c.id)} onClick={(e) => { setClickedButton(e.currentTarget); runCommand(c.id); }}>
        {content}
      </button>
    );
  };

  return (
    <header className="ribbon" aria-label={t('ribbon.label')}>
      <div className="rtop">
        <div className="rqat" role="toolbar" aria-label={t('ribbon.quickAccess')} data-testid="quick-access">
          {currentSettings().quickAccess.flatMap((id) => {
            const c = choices.get(id);
            if (!c) return [];   // a command this version does not know (settings.json is edited by hand)
            const label = t(c.labelKey);
            return [<button key={id} data-testid={`qat-${id}`} data-cmd={id} className="rqat-btn" title={tipOf(label, id)} aria-label={label}
              disabled={!commandEnabled(id as CommandId, ctx)} onContextMenu={onQat(id)} onClick={(e) => { setClickedButton(e.currentTarget); runCommand(id as CommandId); }}><c.icon className="ic" aria-hidden /></button>];
          })}
        </div>
        <nav className="rtabs" role="tablist">
        <button className="rtab rtab-file" data-testid="ribbon-tab-file" disabled={!!ctx.builder} onClick={onFile}>{t('ribbon.file')}</button>
        {tabs.map((x, i) => (
          <Fragment key={x.id}>
            {x.contextual && i > 0 && !tabs[i - 1].contextual && <span className="rtab-sep" aria-hidden />}
            <button role="tab" aria-selected={x === current} data-testid={`ribbon-tab-${x.id}`}
              className={`rtab${x.contextual ? ' rtab-ctx' : ''}${x === current ? ' is-active' : ''}`}
              onClick={() => select(x.id)} onDoubleClick={toggleCollapsed}>{x.label ?? t(x.labelKey)}</button>
          </Fragment>
        ))}
        </nav>
      </div>
      <div className="rbody-wrap" hidden={hidden} onClickCapture={(e) => { if ((e.target as HTMLElement).closest('button')) setTimeout(() => peekRibbon(false), 0); }}>
        {/* The browser's own focus scroll stops at the body's edge, under an arrow: bring the focused command clear of the arrows
            (scroll-padding in shell.css). */}
        <div ref={body} className="rbody" role="tabpanel" onScroll={() => { setTip((x) => (x ? { ...x } : x)); measure(); }}
          onFocus={(e) => e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })}>
          {current.groups.filter((g) => !g.visible || g.visible(ctx)).map((g) => {
            // large buttons alone, consecutive small ones stacked in columns, icon-only ones in a grid of three rows
            const shown = g.commands.filter((x) => !x.visible || x.visible(ctx));
            const items: Item[] = [];
            for (const c of shown) {
              const last = items[items.length - 1];
              if (c.size === 'lg') items.push(c);
              else if (last && 'cmds' in last && last.size === c.size && (c.size === 'xs' || last.cmds.length < STACK)) last.cmds.push(c);
              else items.push({ size: c.size, cmds: [c] });
            }
            const split = g.split && shown.length > 1;
            return (
              <div key={g.id} className="rgroup" role="group" aria-label={g.label ?? t(g.labelKey)} data-testid={`ribbon-group-${g.id}`}>
                <div className="ritems">
                  {g.rows ? <div className="rrows">{g.rows.map((row, i) => (
                    <div key={i} className="rrow">{row.map((id, j) => { const c = shown.find((x) => x.id === id); return id === '|' ? <span key={j} className="rsep" aria-hidden /> : c ? button(c) : null; })}</div>))}</div>
                    : split ? viewSplit(shown) : items.map((it, i) => (!('cmds' in it) ? button(it)
                    : it.size === 'sm' ? <div key={i} className="rstack">{it.cmds.map(button)}</div>
                    : <div key={i} className="rgrid" style={{ gridTemplateColumns: `repeat(${Math.ceil(it.cmds.length / STACK)}, auto)` }}>{it.cmds.map(button)}</div>))}
                </div>
                <div className="rlabel" aria-hidden>{g.label ?? t(g.labelKey)}</div>
              </div>
            );
          })}
        </div>
        {edges.left && (
          <button className="rscroll rscroll-l" data-testid="ribbon-scroll-left" tabIndex={-1} aria-label={t('ribbon.scrollLeft')} title={t('ribbon.scrollLeft')}
            onClick={() => scroll(-1)}><ChevronLeft className="ic" aria-hidden /></button>
        )}
        {edges.right && (
          <button className="rscroll rscroll-r" data-testid="ribbon-scroll-right" tabIndex={-1} aria-label={t('ribbon.scrollRight')} title={t('ribbon.scrollRight')}
            onClick={() => scroll(1)}><ChevronRight className="ic" aria-hidden /></button>
        )}
      </div>
      {kt && createPortal(<>{ktTips.filter((x) => x.tip.toUpperCase().startsWith(kt.typed.toUpperCase())).map((x) => {
        const r = x.el.getBoundingClientRect();
        // a small stacked button (three to a column) takes its badge at its left edge, so that neighbours never cover each other
        const small = x.kind === 'cmd' && r.height < 40;
        return <span key={`${x.kind}:${x.id}`} className="keytip" data-testid={`keytip-${x.kind}-${x.id}`} style={small ? { left: r.left + 10, top: r.top + r.height / 2 - 8 } : { left: r.left + r.width / 2, top: r.bottom - 6 }}>{x.tip}</span>;
      })}</>, document.body)}
      {qatMenu && (() => {
        const on = currentSettings().quickAccess.includes(qatMenu.id);
        return (
          <PopupMenu x={qatMenu.x} y={qatMenu.y} testId="qat-menu" labelKey="ribbon.quickAccess" onClose={() => setQatMenu(null)}>
            <button type="button" role="menuitem" data-testid={on ? 'qat-menu-remove' : 'qat-menu-add'} disabled={!on && currentSettings().quickAccess.length >= 30}
              title={!on && currentSettings().quickAccess.length >= 30 ? t('options.qat.full') : undefined} onClick={() => {
              const ids = currentSettings().quickAccess;
              writeQuickAccess(on ? ids.filter((x) => x !== qatMenu.id) : [...ids, qatMenu.id]);
              setQatMenu(null);
            }}>{t(on ? 'customize.qatRemove' : 'customize.qatAdd')}</button>
          </PopupMenu>
        );
      })()}
    </header>
  );
}
