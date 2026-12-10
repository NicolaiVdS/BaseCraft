import { AppWindow, Code, LayoutTemplate, PencilRuler, ScrollText, Sheet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DocMode } from '../state/app-state';
import { commandEnabled, commandState, commandsVersion, runCommand, subscribeCommands, type CommandId, type RibbonContext } from './ribbon-model';
import { useSyncExternalStore } from 'react';
import { ExportStatus } from '../exchange/ExportStatus';

export function StatusBar({ ctx }: { ctx: RibbonContext }) {
  const { t } = useTranslation();
  useSyncExternalStore(subscribeCommands, commandsVersion);
  const { mode } = ctx;
  const form = ctx.kind === 'form';   // M10: Form view is the form's run mode, Datasheet view its datasheet mode
  const button = (id: string, label: string, cmd: CommandId, on: boolean, Icon: typeof Sheet) => (
    <button data-testid={`status-view-${id}`} className={on ? 'is-on' : ''} title={label} aria-label={label}
      aria-pressed={on} disabled={!commandEnabled(cmd, ctx)}
      onClick={() => runCommand(cmd)}>
      <Icon className="ic" aria-hidden />
    </button>
  );
  const view = (m: DocMode | 'form', Icon: typeof Sheet) => {
    const cmd = m === 'design' ? 'viewDesign' : m === 'form' ? 'viewForm' : m === 'layout' ? 'viewLayout' : m === 'state' ? 'viewState' : 'viewDatasheet';
    const on = form ? mode === (m === 'form' ? 'run' : m) : mode === m || (m === 'datasheet' && mode === 'run');
    // a report's second view is its print preview (shell-V02): named as its ribbon command is, not « Datasheet View »
    const label = ctx.kind === 'report' && m === 'datasheet' ? t('ribbon.cmd.viewPrintPreview') : t(`status.mode.${m}`);
    return button(m, label, cmd, commandState(cmd)?.active ?? on, Icon);
  };
  const sql = commandState('viewSql')?.active === true; // A3: a query's SQL view (part of its Design view)
  const flash = useSyncExternalStore(subscribeFlash, flashNow);
  const macroText = useSyncExternalStore(subscribeFlash, macroTextNow);
  const controlText = useSyncExternalStore(subscribeFlash, controlTextNow);
  return (
    <footer className="status">
      <span data-testid="status-mode">{sql ? t('status.mode.sql') : mode && mode !== 'run' ? t(`status.mode.${mode}`) : t('status.ready')}</span>
      {/* the live region stays mounted (one inserted with its text is not announced); the inner span restarts the flash */}
      <span role="status" data-testid="status-message"><span className="status-flash" key={flash?.n}>{flash ? t(flash.key) : macroText || controlText}</span></span>
      <ExportStatus />
      <div className="views" role="group" aria-label={t('status.views')}>
        {form && view('form', AppWindow)}
        {ctx.kind === 'report' && view('state', ScrollText) /* Mode État: first of a report's views (Access) */}
        {ctx.kind !== 'macro' && ctx.kind !== 'module' && view('datasheet', Sheet) /* a macro has no datasheet */}
        {ctx.kind === 'query' && !ctx.runMode && button('sql', t('status.mode.sql'), 'viewSql', sql, Code) /* A3: Access's order */}
        {(form || ctx.kind === 'report') && !ctx.runMode && view('layout', LayoutTemplate) /* L2, L3 : le mode Page, juste avant Création (Access) */}
        {!ctx.runMode && view('design', PencilRuler) /* B3 R10: run mode has no Design view */}
      </div>
    </footer>
  );
}

// A short message in the status bar (a form's type-ahead dropped…), shown a few seconds with a flash.
let flashed: { key: string; n: number } | null = null;
const flashListeners = new Set<() => void>();
let flashTimer: ReturnType<typeof setTimeout> | undefined;
const subscribeFlash = (cb: () => void) => { flashListeners.add(cb); return () => { flashListeners.delete(cb); }; };
const flashNow = () => flashed;
// The text a macro's Echo action puts in the status bar, until it is cleared (the end of the run, or Echo On).
let echoText = '';
const macroTextNow = () => echoText;
// The Status Bar Text of the control that has the focus (else its field's Description, as Access), shown while a form's control holds the focus.
let controlText = '';
const controlTextNow = () => controlText;
export function setControlStatusText(text: string): void { if (text !== controlText) { controlText = text; flashListeners.forEach((cb) => cb()); } }
export function setStatusText(text: string): void { echoText = text; flashListeners.forEach((cb) => cb()); }
export function flashStatus(key: string): void {
  flashed = { key, n: (flashed?.n ?? 0) + 1 };
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { flashed = null; flashListeners.forEach((cb) => cb()); }, 4000);
  flashListeners.forEach((cb) => cb());
}
