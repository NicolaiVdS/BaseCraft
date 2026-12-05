// A synchronous copy of the workstation settings for code that is not under App (keyboard handlers read it on each key, never over IPC).
import type { AppSettings } from '../shared/api';
import { AUTO_INDEX_DEFAULT } from '../shared/auto-index';
import type { FieldDefaults } from '../shared/field-types';
import type { UiLanguage } from '../shared/i18n';
import type { PageSetup } from '../shared/report/model';
import { DEFAULT_SETTINGS } from '../shared/settings-defaults';
import { api } from './bridge';
import { setRibbonCustom } from './shell/ribbon-model';
import { currentBaseOptions } from './shell/startup';

let current: AppSettings & { uiLanguage?: UiLanguage } = DEFAULT_SETTINGS;
/** DEFAULT_SETTINGS until App publishes. */
export function currentSettings(): AppSettings & { uiLanguage?: UiLanguage } { return current; }
/** App calls it wherever it sets its own settings state. Also sets the designer font variables (O3 R7: they apply at once). */
export function publishSettings(s: AppSettings & { uiLanguage?: UiLanguage }): void {
  current = s;
  setRibbonCustom(s.ribbonCustom);
  if (typeof document === 'undefined') return;
  const st = document.documentElement.style;
  st.setProperty('--bc-sheet-font', `${(s.propertySheetFontSize * 4) / 3}px`);
  st.setProperty('--bc-qd-font', `${(s.queryFontSize * 4) / 3}px`);
  st.setProperty('--bc-qd-font-family', `"${s.queryFontName}", var(--bc-font)`);
}
/** Four-digit year (O2 R11): on for every database or for this one. */
export function fourDigitYear(): boolean { return current.fourDigitYearAll || currentBaseOptions().fourDigitYear; }
/** What a new field takes (O3 R3). */
export function fieldDefaults(): FieldDefaults { return { type: current.defaultFieldType, textSize: current.defaultTextSize, numberSize: current.defaultNumberSize }; }
/** The AutoIndex list: the typed one, else the UI language's default. */
export function autoIndexList(): string { return current.autoIndex ?? AUTO_INDEX_DEFAULT[current.uiLanguage ?? 'en']; }
/** Default margins of a new report (O3 R9). */
export function printMargins(): PageSetup['margins'] {
  return { top: current.printMarginTop, right: current.printMarginRight, bottom: current.printMarginBottom, left: current.printMarginLeft };
}

/** The interface zoom steps (percent), Chromium's. */
export const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
/** The zoom after one step up (1), down (-1) or back to 100 % (0). */
export function nextZoom(cur: number, dir: -1 | 0 | 1): number {
  if (dir === 0) return 100;
  const up = ZOOM_STEPS.find((z) => z > cur), down = [...ZOOM_STEPS].reverse().find((z) => z < cur);
  return (dir > 0 ? up : down) ?? cur;
}
/** The open base's zoom options (Default Zoom, Disable Zoom); null between bases. */
export interface BaseZoom { defaultZoom: number; zoomDisabled: boolean }
/** The zoom a base imposes while it is open: its default when that is not 100 or when zoom is disabled; null leaves the workstation's. */
export const zoomOverrideOf = (z: BaseZoom | null): number | null => (z && (z.zoomDisabled || z.defaultZoom !== 100) ? z.defaultZoom : null);
export type ZoomAction = { kind: 'none' } | { kind: 'override'; percent: number } | { kind: 'setting'; percent: number };
/** What a Ctrl +/-/0 does. A base that disables zoom: nothing. A base zoom in force: the steps move it for this opening only, Ctrl+0 returns
 *  to the base's default. Otherwise the workstation setting, Ctrl+0 back to 100 %. */
export function zoomAction(base: BaseZoom | null, override: number | null, workstation: number, dir: -1 | 0 | 1): ZoomAction {
  if (base?.zoomDisabled) return { kind: 'none' };
  if (base && override !== null) return { kind: 'override', percent: dir === 0 ? base.defaultZoom : nextZoom(override, dir) };
  const z = nextZoom(workstation, dir);
  return z === workstation ? { kind: 'none' } : { kind: 'setting', percent: z };
}
let baseZoom: BaseZoom | null = null;
let zoomOverride: number | null = null;
/** Whether the open base disables zoom: the keys and the wheel are left alone, and Options > General says why its zoom has no effect. */
export const zoomLocked = (): boolean => !!baseZoom?.zoomDisabled;
/** The open base's zoom, at its opening (not bypassed) and when it changes; null when the base closes: the workstation zoom is back. */
export function applyBaseZoom(z: BaseZoom | null): void {
  baseZoom = z;
  zoomOverride = zoomOverrideOf(z);
  void api.app.setZoomOverride(zoomOverride).catch(() => {});
}
/** Ctrl + plus / minus / wheel / 0. */
export function zoomBy(dir: -1 | 0 | 1): void {
  const a = zoomAction(baseZoom, zoomOverride, current.interfaceZoom, dir);
  if (a.kind === 'override') { zoomOverride = a.percent; void api.app.setZoomOverride(a.percent).catch(() => {}); }
  else if (a.kind === 'setting') void api.app.setSetting('interfaceZoom', a.percent).catch(() => {});
}
