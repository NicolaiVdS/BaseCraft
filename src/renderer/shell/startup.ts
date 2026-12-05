// La séquence de démarrage d'une base (B3 R3) : l'interface que demandent ses options, son formulaire de démarrage, puis AutoExec.
// Sans E/S : App fournit ce qu'elle touche (StartupDeps).
import { useSyncExternalStore } from 'react';
import { RUNTIME } from '../../shared/product';
import { DEFAULT_STARTUP, type StartupOptions } from '../../shared/startup';
import type { RunOutcome } from '../macro/engine';

export interface StartupUi {
  ribbon: 'full' | 'simplified';
  runMode: boolean;
  statusBar: boolean;
  documentTabs: boolean;
  /** Overlapping windows (C6): the open objects are windows in the client area, not document tabs. */
  overlapping: boolean;
  specialKeys: boolean;
  shortcutMenus: boolean;
  datasheetDesign: boolean;
}
export const FULL_UI: StartupUi = Object.freeze({ ribbon: 'full', runMode: false, statusBar: true, documentTabs: true, overlapping: false, specialKeys: true, shortcutMenus: true, datasheetDesign: true });

/** BaseCraft Runtime's UI, whatever the base asks (B5): run mode, the simplified ribbon. The switches are the base's (startupUi). */
export const RUNTIME_UI: StartupUi = Object.freeze({ ...FULL_UI, ribbon: 'simplified', runMode: true });

/** The UI before and between openings. */
export function baseUi(runtime = RUNTIME): StartupUi {
  return runtime ? RUNTIME_UI : FULL_UI;
}

/** Run mode implies the simplified ribbon (R10); the Runtime is always in run mode; full menus off is run mode (O1 R4).
 *  The switches are the base's, in the Runtime too. */
export function startupUi(o: StartupOptions, runtime = RUNTIME): StartupUi {
  const runMode = runtime || o.runMode || !o.fullMenus;
  return {
    ribbon: runMode ? 'simplified' : o.ribbon, runMode,
    statusBar: o.statusBar, documentTabs: o.documentTabs, overlapping: o.overlappingWindows, specialKeys: o.specialKeys, shortcutMenus: o.shortcutMenus, datasheetDesign: o.datasheetDesign,
  };
}

let runtimeNow = RUNTIME;
/** Whether the open base is a runtime base (the Runtime product, or a .basecraftr file): App publishes it at each opening. */
export function isRuntimeNow(): boolean { return runtimeNow; }
export function publishRuntime(runtime: boolean): void { runtimeNow = runtime; }

let current = baseUi();
/** The UI App shows now, for code that is not under App (a datasheet): App publishes it wherever it sets its own. */
export function currentUi(): StartupUi { return current; }
export function publishUi(ui: StartupUi): void { current = ui; }

let base: StartupOptions = DEFAULT_STARTUP;
/** The open base's options (O2: four-digit year, truncated numbers, filter lists), for code that is not under App; DEFAULT_STARTUP between openings. */
export function currentBaseOptions(): StartupOptions { return base; }
const baseListeners = new Set<() => void>();
export function publishBaseOptions(o: StartupOptions): void { base = o; baseListeners.forEach((f) => f()); }
/** The open base's options, re-rendering the caller when they are published (a view whose command states depend on them). */
export function useBaseOptions(): StartupOptions {
  return useSyncExternalStore((f) => { baseListeners.add(f); return () => { baseListeners.delete(f); }; }, currentBaseOptions);
}

export interface StartupDeps {
  setUi(ui: StartupUi): void;
  /** dispatch setNav { visible, strip: visible } */
  setNav(visible: boolean): void;
  /** The stored name (sameName), dispatch open 'run', then whenFormOpened. */
  openForm(name: string): Promise<'opened' | 'notFound' | 'cancelled'>;
  /** runMacroByName */
  runAutoExec(name: string): Promise<RunOutcome | null>;
  /** modal: startup.formNotFound */
  formNotFound(name: string): Promise<void>;
  /** The same opening (no other base meanwhile). */
  stillCurrent(): boolean;
}

/** R3 steps 2–4; bypass: nothing. Resolves whether AutoExec stopped on a blocked action (R6). */
export async function runStartup(o: StartupOptions, autoExec: string | null, bypass: boolean, d: StartupDeps, runtime = RUNTIME): Promise<{ autoExecBlocked: boolean }> {
  const none = { autoExecBlocked: false };
  if (bypass) return none;
  d.setUi(startupUi(o, runtime));
  d.setNav(o.showNavPane && !o.runMode);   // run mode hides the Navigation Pane (R10)
  if (o.startupForm) {
    const r = await d.openForm(o.startupForm);
    if (!d.stillCurrent()) return none;
    if (r === 'notFound') await d.formNotFound(o.startupForm);   // R8: a cancelled On Open is silent (its own macro explains)
  }
  if (!autoExec || !d.stillCurrent()) return none;
  const outcome = await d.runAutoExec(autoExec);
  return { autoExecBlocked: outcome?.ok === false && outcome.failure.code === 'blocked' };
}
