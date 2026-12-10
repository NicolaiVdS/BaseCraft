// window.basecraft for a browser: the preload's shape (generated from its source) over a transport to the server. What Electron's main process
// did for the one window (settings, clipboard, external links, spell check, close veto) is done here, per browser; every other call is the server's.
import { CH, SETTING_KEYS, type AppSettings, type BasecraftApi, type SettingsView } from '../shared/api';
import { isLanguageCode, resolveUiLanguage, type LanguagePack } from '../shared/i18n';
import { regionTag } from '../shared/locale-format';
import { safeUrl } from '../shared/hyperlink';
import { DEFAULT_SETTINGS } from '../shared/settings-defaults';
import type { Shape } from './preload-shape';
import { attachmentCalls, type AttachmentEnv } from './attachments';
import { createJobs, outputCalls, type OutputEnv } from './outputs';

export interface Transport {
  /** The server's answer to one channel (a CH key), or its error with the `bc:` code as message. */
  call(ch: string, args: unknown[]): Promise<unknown>;
  /** A server push (a CH value). */
  on(ch: string, cb: (value: unknown) => void): () => void;
}
/** What the page's environment lends: injected so the shim runs under test. */
export interface BrowserEnv extends Partial<AttachmentEnv>, Partial<Pick<OutputEnv, 'printHtml' | 'printPage'>> {
  get(key: string): string | null;
  set(key: string, value: string): void;
  language: string;
  /** `?bc-e2e` in the address: the renderer then shows its Python host as window.__bcPython (tests drive it). Nothing else changes. */
  e2e: boolean;
  openUrl(url: string): void;
  clipboard: { readText(): Promise<string>; writeText(text: string): Promise<void> };
  edit(cmd: 'cut' | 'copy' | 'paste'): void;
}

const STORE_KEY = 'bc.settings';
// file-system concepts (trusted folders, network trust, default folder, recent files) mean nothing to a browser
const KEYS: readonly string[] = SETTING_KEYS.filter((k) => !['trustedLocations', 'trustNetwork', 'defaultFolder', 'openLast', 'openMode', 'recentCount'].includes(k));

/** JSON has no `undefined`: an absent trailing argument is dropped (the validators take `undefined` for it), an interior one is sent as null. */
function wireArgs(a: unknown[]): unknown[] {
  const out = a.map((x) => (x === undefined ? null : x));
  let n = a.length;
  while (n > 0 && a[n - 1] === undefined) n--;
  return out.slice(0, n);
}

const NO_UPDATE = { available: false, choice: 'no', ask: false, lastCheck: null, newer: null };

export function buildApi(shape: Shape, t: Transport, env: BrowserEnv): BasecraftApi {
  // settings: this browser's own (study 2.3), never the server's; the language and region resolve from the browser's language
  const stored = (): Partial<AppSettings> => {
    try {
      const v = JSON.parse(env.get(STORE_KEY) ?? '{}') as Record<string, unknown>;
      return Object.fromEntries(Object.entries(v).filter(([k]) => k === 'locale' || k === 'theme' || KEYS.includes(k)));
    } catch { return {}; }
  };
  let packs: LanguagePack[] = [];
  const view = (): SettingsView => {
    const s = { ...DEFAULT_SETTINGS, ...stored() } as AppSettings;
    return { ...s, uiLanguage: resolveUiLanguage(s.locale, env.language, packs.filter((p) => p.texts).map((p) => p.code)), region: regionTag(env.language) };
  };
  const listeners = new Set<(s: SettingsView) => void>();
  const tell = () => { const s = view(); for (const cb of listeners) cb(s); };
  const update = (patch: Partial<AppSettings>) => { env.set(STORE_KEY, JSON.stringify({ ...stored(), ...patch })); tell(); };
  // the server's language files, asked once per page. The settings never wait for them (the server may still be opening the base):
  // when they change the language shown, the page is told as for a settings write
  let asking: Promise<LanguagePack[]> | undefined;
  const languages = () => (asking ??= (t.call('appLanguages', []) as Promise<LanguagePack[] | null>).then((l) => {
    const before = view().uiLanguage;
    packs = l ?? [];
    if (view().uiLanguage !== before) tell();
    return packs;
  }, () => { asking = undefined; return []; }));
  const invalid = (): never => { throw new TypeError('bc:invalidArgument'); };

  // the channels the browser answers itself (channels.ts BROWSER), by CH key
  const mine: Record<string, (...a: any[]) => unknown> = {
    getSettings: () => { void languages(); return view(); },
    appLanguages: () => languages(),
    setLocale: (l: unknown) => update({ locale: l === 'system' || isLanguageCode(l) ? l as string : invalid() }),
    setTheme: (v: unknown) => update({ theme: v === 'system' || v === 'light' || v === 'dark' ? v : invalid() }),
    setSetting: (k: unknown, v: unknown) => { if (typeof k !== 'string' || !KEYS.includes(k)) invalid(); update({ [k as string]: v }); },
    pickFolder: () => null,
    openExternal: () => undefined, // only the About links, which the web shows none of
    // the update notice is the desktop's: a browser neither asks nor checks anything
    updateState: () => NO_UPDATE, updateAnswer: () => NO_UPDATE, updateCheckNow: () => ({ ok: false, state: NO_UPDATE }), updateSkip: () => NO_UPDATE, updateWhatsNew: () => undefined,
    openHyperlink: (url: unknown) => { const u = safeUrl(url); if (u === null) invalid(); env.openUrl(u!); },
    appSetIcon: () => undefined, appReadClipboard: () => env.clipboard.readText(), appWriteClipboard: (text: unknown) => env.clipboard.writeText(String(text)),
    edit: (cmd: unknown) => { if (cmd !== 'cut' && cmd !== 'copy' && cmd !== 'paste') invalid(); env.edit(cmd as 'cut' | 'copy' | 'paste'); },
    beep: () => undefined, setZoomOverride: () => undefined, spellCheck: () => ({}), spellPrepare: () => false, closeAllowed: () => undefined, closeAck: () => undefined, linksCanRemember: () => false,
  };
  // the browser's own spell check marks words; BaseCraft's marking (Windows, Hunspell) is not used
  // attachments: bytes on HTTP routes (attachments.ts); without the page's own means (tests) they refuse
  const files = env.http && env.saveFile
    ? attachmentCalls({ http: env.http, saveFile: env.saveFile }, (c) => t.call('attList', c) as Promise<{ id: number }[]>) : {};
  Object.assign(mine, files);
  // reports and exports: downloads on HTTP routes, the browser's own print (outputs.ts)
  const jobs = createJobs();
  if (env.http && env.saveFile) Object.assign(mine, outputCalls({ http: env.http, saveFile: env.saveFile, printHtml: env.printHtml ?? (async () => invalid()), printPage: env.printPage ?? (() => undefined) }, jobs));
  const custom: Record<string, (...a: any[]) => unknown> = { isMisspelled: () => false, spellSuggestions: () => [], onCloseRequested: () => () => undefined };

  const api: Record<string, unknown> = { e2e: env.e2e, web: true };
  for (const [group, methods] of Object.entries(shape)) {
    const g: Record<string, unknown> = {};
    for (const [name, m] of Object.entries(methods)) {
      if (m.kind === 'custom') { g[name] = custom[name] ?? (() => invalid()); continue; }
      const ch = m.ch!;
      if (m.kind === 'on') {
        g[name] = ch === 'settingsChanged'
          ? (cb: (s: SettingsView) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; }
          : ch === 'exportJobs' ? jobs.onJobs
          : ch === 'exchangeLostResult' ? () => () => {} // a reload of the page loses a download: nothing to tell
          : (cb: (v: unknown) => void) => t.on((CH as Record<string, string>)[ch]!, cb);
      } else if (mine[ch]) {
        g[name] = async (...a: unknown[]) => mine[ch]!(...a);
      } else {
        // the desktop's rejection text, which the renderer's `bc:` parsing reads (bridge.ts)
        g[name] = (...a: unknown[]) => t.call(ch, wireArgs(a)).catch((e: Error) => {
          throw new Error(`Error invoking remote method '${(CH as Record<string, string>)[ch]}': Error: ${e.message}`);
        });
      }
    }
    api[group] = g;
  }
  return api as unknown as BasecraftApi;
}
