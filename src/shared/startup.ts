// Options de démarrage de la base (bc_meta, options.startup) : le modèle, sans E/S. Le contenu vient d'un fichier non fiable :
// chaque clé est lue seule, une valeur fausse ou inconnue (d'une version plus récente) donne le défaut, et chaque défaut
// montre plus, jamais moins : le propriétaire n'est jamais enfermé dehors (R12).
import { isValidObjectName } from './field-types';

export interface StartupOptions {
  /** '' : BaseCraft's title. */
  appTitle: string;
  /** '' : BaseCraft's icon; else a base64 PNG. */
  appIcon: string;
  /** '' : none. */
  startupForm: string;
  showNavPane: boolean;
  ribbon: 'full' | 'simplified';
  runMode: boolean;
  /** Display the status bar. */
  statusBar: boolean;
  /** Display the document tabs. */
  documentTabs: boolean;
  /** Document Window Options: overlapping windows instead of document tabs (C6; read when the base opens). */
  overlappingWindows: boolean;
  /** Use the special keys (F11 shows or hides the Navigation Pane). */
  specialKeys: boolean;
  /** Compact the base when it closes (read by the main process at close). */
  compactOnClose: boolean;
  /** Table design changes in Datasheet view. */
  datasheetDesign: boolean;
  /** Off: run mode without the pane rule (R4). */
  fullMenus: boolean;
  /** Off: the Navigation Pane opens no shortcut menu. */
  shortcutMenus: boolean;
  /** The application icon is the icon of forms and reports (needs appIcon). */
  iconForForms: boolean;
  /** A front-end application: its local tables are reference only (C3 R1). */
  frontEnd: boolean;
  /** A shared data file: opened in shared mode by several workstations (C3 R1). */
  dataFile: boolean;
  /** Four-digit year in custom date formats (O2 R11); the workstation's own switch is fourDigitYearAll. */
  fourDigitYear: boolean;
  /** Number cells too narrow for their text show #### (O2 R13). */
  checkTruncatedNumbers: boolean;
  /** Filter menu value lists of local indexed / non-indexed fields, and their record limit 0..32766 (O2 R14). */
  filterListIndexed: boolean; filterListNonIndexed: boolean; filterListMax: number;
  /** Name AutoCorrect (O4 R2): find the objects that use a renamed name; rewrite them; log each change. Effectuer needs Suivi, Historique needs Effectuer. */
  trackNameAutoCorrect: boolean; performNameAutoCorrect: boolean; logNameAutoCorrect: boolean;
  /** Default Zoom (percent, 25..300) of the interface: applied when the base opens or the option changes, only when not 100 or when zoom is disabled. */
  defaultZoom: number;
  /** Disable Zoom: Ctrl+wheel and Ctrl +/-/0 do nothing. */
  zoomDisabled: boolean;
  /** Enable Layout View: off, no form or report enters Layout view (as every AllowLayoutView = false). */
  layoutView: boolean;
  /** Filter menu value lists of server (ODBC) fields, whatever their index. */
  filterListOdbc: boolean;
}

export const DEFAULT_STARTUP: StartupOptions = Object.freeze({
  appTitle: '', appIcon: '', startupForm: '', showNavPane: true, ribbon: 'full', runMode: false,
  statusBar: true, documentTabs: true, overlappingWindows: false, specialKeys: true, compactOnClose: false, datasheetDesign: true, fullMenus: true, shortcutMenus: true, iconForForms: false,
  frontEnd: false, dataFile: false,
  fourDigitYear: false, checkTruncatedNumbers: true, filterListIndexed: true, filterListNonIndexed: true, filterListMax: 1000,
  trackNameAutoCorrect: true, performNameAutoCorrect: true, logNameAutoCorrect: false,
  defaultZoom: 100, zoomDisabled: false, layoutView: true, filterListOdbc: false,
});

/** Access's limit for a text property, in code points. */
export const MAX_APP_TITLE = 255;
/** The stored icon (a PNG re-encoded to at most 256 x 256), in base64 characters. */
export const MAX_ICON_BASE64 = 700_000;

/** A window title: C0 and C1 controls and the bidirectional overrides and isolates removed (they could reorder the text
 *  shown), trimmed, at most MAX_APP_TITLE code points. Idempotent. */
export function cleanTitle(s: string): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u202A-\u202E\u2066-\u2069]/g, '').trim();
  let out = '';
  let n = 0;
  for (const ch of t) { // stops at the limit: a huge string is never spread
    if (n++ === MAX_APP_TITLE) break;
    out += ch;
  }
  return out.trimEnd();
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Base64 of at most MAX_ICON_BASE64 characters whose bytes start with the PNG signature. The size of the picture is
 *  checked where the PNG is decoded, from its header, before any decoding. */
export function isValidIcon(s: string): boolean {
  if (s.length < 12 || s.length > MAX_ICON_BASE64 || s.length % 4 !== 0 || !BASE64.test(s)) return false;
  const head = atob(s.slice(0, 12)); // 9 bytes: the 8 of the signature are read from the first 12 characters only
  return PNG_SIGNATURE.every((b, i) => head.charCodeAt(i) === b);
}

/** The options as stored, key by key (R12). Never throws; always a new object. */
export function readStartup(raw: unknown): StartupOptions {
  const o: Record<string, unknown> = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    appTitle: typeof o.appTitle === 'string' ? cleanTitle(o.appTitle) : DEFAULT_STARTUP.appTitle,
    appIcon: typeof o.appIcon === 'string' && isValidIcon(o.appIcon) ? o.appIcon : DEFAULT_STARTUP.appIcon,
    startupForm: typeof o.startupForm === 'string' && isValidObjectName(o.startupForm) ? o.startupForm : DEFAULT_STARTUP.startupForm,
    showNavPane: typeof o.showNavPane === 'boolean' ? o.showNavPane : DEFAULT_STARTUP.showNavPane,
    ribbon: o.ribbon === 'simplified' ? 'simplified' : DEFAULT_STARTUP.ribbon,
    runMode: typeof o.runMode === 'boolean' ? o.runMode : DEFAULT_STARTUP.runMode,
    statusBar: typeof o.statusBar === 'boolean' ? o.statusBar : DEFAULT_STARTUP.statusBar,
    documentTabs: typeof o.documentTabs === 'boolean' ? o.documentTabs : DEFAULT_STARTUP.documentTabs,
    overlappingWindows: typeof o.overlappingWindows === 'boolean' ? o.overlappingWindows : DEFAULT_STARTUP.overlappingWindows,
    specialKeys: typeof o.specialKeys === 'boolean' ? o.specialKeys : DEFAULT_STARTUP.specialKeys,
    compactOnClose: typeof o.compactOnClose === 'boolean' ? o.compactOnClose : DEFAULT_STARTUP.compactOnClose,
    datasheetDesign: typeof o.datasheetDesign === 'boolean' ? o.datasheetDesign : DEFAULT_STARTUP.datasheetDesign,
    fullMenus: typeof o.fullMenus === 'boolean' ? o.fullMenus : DEFAULT_STARTUP.fullMenus,
    shortcutMenus: typeof o.shortcutMenus === 'boolean' ? o.shortcutMenus : DEFAULT_STARTUP.shortcutMenus,
    iconForForms: typeof o.iconForForms === 'boolean' ? o.iconForForms : DEFAULT_STARTUP.iconForForms,
    frontEnd: typeof o.frontEnd === 'boolean' ? o.frontEnd : DEFAULT_STARTUP.frontEnd,
    dataFile: typeof o.dataFile === 'boolean' ? o.dataFile : DEFAULT_STARTUP.dataFile,
    fourDigitYear: typeof o.fourDigitYear === 'boolean' ? o.fourDigitYear : DEFAULT_STARTUP.fourDigitYear,
    checkTruncatedNumbers: typeof o.checkTruncatedNumbers === 'boolean' ? o.checkTruncatedNumbers : DEFAULT_STARTUP.checkTruncatedNumbers,
    filterListIndexed: typeof o.filterListIndexed === 'boolean' ? o.filterListIndexed : DEFAULT_STARTUP.filterListIndexed,
    filterListNonIndexed: typeof o.filterListNonIndexed === 'boolean' ? o.filterListNonIndexed : DEFAULT_STARTUP.filterListNonIndexed,
    filterListMax: Number.isInteger(o.filterListMax) && (o.filterListMax as number) >= 0 && (o.filterListMax as number) <= 32766 ? (o.filterListMax as number) : DEFAULT_STARTUP.filterListMax,
    trackNameAutoCorrect: typeof o.trackNameAutoCorrect === 'boolean' ? o.trackNameAutoCorrect : DEFAULT_STARTUP.trackNameAutoCorrect,
    performNameAutoCorrect: typeof o.performNameAutoCorrect === 'boolean' ? o.performNameAutoCorrect : DEFAULT_STARTUP.performNameAutoCorrect,
    logNameAutoCorrect: typeof o.logNameAutoCorrect === 'boolean' ? o.logNameAutoCorrect : DEFAULT_STARTUP.logNameAutoCorrect,
    defaultZoom: Number.isInteger(o.defaultZoom) && (o.defaultZoom as number) >= 25 && (o.defaultZoom as number) <= 300 ? (o.defaultZoom as number) : DEFAULT_STARTUP.defaultZoom,
    zoomDisabled: typeof o.zoomDisabled === 'boolean' ? o.zoomDisabled : DEFAULT_STARTUP.zoomDisabled,
    layoutView: typeof o.layoutView === 'boolean' ? o.layoutView : DEFAULT_STARTUP.layoutView,
    filterListOdbc: typeof o.filterListOdbc === 'boolean' ? o.filterListOdbc : DEFAULT_STARTUP.filterListOdbc,
  };
}

/** Whether the options hide or open something Shift can bypass (the title, the icon, the icon for forms and compact on close
 *  hide nothing: they always apply, R2). */
export function startupHides(o: StartupOptions): boolean {
  return o.startupForm !== '' || !o.showNavPane || o.ribbon === 'simplified' || o.runMode
    || !o.statusBar || !o.documentTabs || !o.specialKeys || !o.datasheetDesign || !o.fullMenus || !o.shortcutMenus;
}

/** Something Shift can bypass: options that hide or open something, or an AutoExec macro. */
export function hasStartup(o: StartupOptions, autoExec: boolean): boolean {
  return startupHides(o) || autoExec;
}
