// Polices embarquées (spec 4.7, contrat 1.5) : mêmes mesures sur les trois systèmes. Noms seulement ; le lot A5 ajoute les
// fichiers et les tables de mesure dans ce module, sans changer ces deux exports.
import { sameName } from './field-types';
import { DEFAULT_THEME, type Theme } from './design/theme';
import type { FontMetrics } from './font-metrics';

export const EMBEDDED_FONTS: { family: string; generic: 'sans-serif' | 'serif' | 'monospace' }[] = [
  { family: 'Liberation Sans', generic: 'sans-serif' },
  { family: 'Liberation Serif', generic: 'serif' },
  { family: 'Liberation Mono', generic: 'monospace' },
  { family: 'Carlito', generic: 'sans-serif' },
  { family: 'Caladea', generic: 'serif' },
  { family: 'Inter', generic: 'sans-serif' },
];

/** Any other font is a system font, flagged "not portable". Case ignored. */
export const isEmbeddedFont = (name: string): boolean => EMBEDDED_FONTS.some((f) => sameName(f.family, name));

/** A font name a document, a theme or a setting may hold: any text of a property's length without control characters (a font the computer lacks is not an error). */
export const isFontName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 255 && !/[\x00-\x1f\x7f"\\;<>{}]/.test(v);

/** Office fonts and their metric-compatible embedded font: a layout made with them keeps its line breaks. */
export const FONT_ALIASES: Record<string, string> = {
  Arial: 'Liberation Sans',
  Helvetica: 'Liberation Sans',
  'Times New Roman': 'Liberation Serif',
  'Courier New': 'Liberation Mono',
  Calibri: 'Carlito',
  Cambria: 'Caladea',
};

/** `(Headings)` / `(Body)` : police de titres ou de corps du thème. */
export const isThemeFontRef = (name: string): boolean => name === '(Headings)' || name === '(Body)';

/** A theme reference becomes the theme's font; any other name is unchanged. */
export const resolveThemeFont = (name: string, theme: Theme): string =>
  name === '(Headings)' ? theme.fonts.major : name === '(Body)' ? theme.fonts.minor : name;

/** The family to draw with; portable when it is embedded or aliased to an embedded font. "Not portable" in the UI = !portable. */
export function resolveFont(ref: string, theme: Theme = DEFAULT_THEME): { family: string; portable: boolean } {
  const name = resolveThemeFont(ref, theme);
  const embedded = EMBEDDED_FONTS.find((f) => sameName(f.family, name));
  if (embedded) return { family: embedded.family, portable: true };
  const alias = Object.keys(FONT_ALIASES).find((a) => sameName(a, name));
  return alias ? { family: FONT_ALIASES[alias]!, portable: true } : { family: name, portable: false };
}

// --- A5 : fichiers des polices embarquées (src/renderer/public/fonts/, servis sous fonts/) ---

export type FontStyleKey = 'regular' | 'bold' | 'italic' | 'boldItalic';

/** Family of EMBEDDED_FONTS → its four TTF files ("Liberation Sans" → "LiberationSans-Bold.ttf"). */
export const FONT_FILES: Record<string, Record<FontStyleKey, string>> = Object.fromEntries(
  EMBEDDED_FONTS.map(({ family }): [string, Record<FontStyleKey, string>] => {
    const base = family.replaceAll(' ', '');
    return [family, { regular: `${base}-Regular.ttf`, bold: `${base}-Bold.ttf`, italic: `${base}-Italic.ttf`,
      boldItalic: `${base}-BoldItalic.ttf` }];
  }),
);

/** CSS name of an embedded family: never collides with an installed system font. */
export const cssFamily = (family: string): string => `BC ${family}`;

/** The generic kind of a font name when nothing else says it (a name is all a document keeps of it): the same words Office users
 *  know (Georgia and Garamond are serifs, Consolas and Menlo fixed-width). Anything else is a sans serif. */
export function genericOf(name: string): 'sans-serif' | 'serif' | 'monospace' {
  if (/\b(mono|monospace|courier|consolas|menlo|monaco|lucida console|terminal|typewriter|cascadia|andale|fixed|code)\b|mono$/i.test(name)) return 'monospace';
  if (/\bsans\b|grotesk|gothic/i.test(name)) return 'sans-serif';
  if (/\b(serif|georgia|garamond|palatino|bookman|book antiqua|century|constantia|times|minion|baskerville|didot|bodoni|caslon|sylfaen|perpetua|rockwell|cochin|hoefler|charter|mincho|batang|simsun|nsimsun|ming|song|cambria|caladea)\b/i.test(name)) return 'serif';
  return 'sans-serif';
}

/** The `font-family` of a form, a datasheet or a designer: the font by name, then the generic kind that stands in for it. */
export const fontStack = (name: string): string => `${cssString(name)}, ${genericOf(name)}`;

/** The bundled family that stands for any font the computer does not have: the one of its generic kind. */
export const fallbackFamily = (name: string): string => EMBEDDED_FONTS.find((f) => f.generic === genericOf(name))!.family;

/** Embedded family (or alias) drawn as is; any other font stands for the bundled family of its generic kind (a layout is always
 *  measured with what is drawn: this family, or the installed font itself, see localMetrics). */
export const embeddedFamily = (family: string): string => {
  const r = resolveFont(family);
  return r.portable ? r.family : fallbackFamily(family);
};

// --- Installed fonts: the renderer of the desktop reads the metrics of the faces it needs (src/renderer/system-fonts.ts) ---

/** Metrics of the installed faces read so far, by lower-case family. A browser and the server never register any: they lay a
 *  report out with the bundled fallback and the browser draws the same. */
const LOCAL = new Map<string, Partial<Record<FontStyleKey, FontMetrics>>>();
const localKey = (family: string): string => family.trim().toLowerCase();
/** An embedded font or an Office alias never uses an installed face: its bundled twin has the same widths, whatever the computer. */
const usesBundled = (name: string): boolean => resolveFont(name).portable;

export function registerLocalFace(family: string, style: FontStyleKey, metrics: FontMetrics): void {
  if (usesBundled(family)) return;
  const k = localKey(family);
  LOCAL.set(k, { ...LOCAL.get(k), [style]: metrics });
}
export const clearLocalFaces = (): void => LOCAL.clear();
/** True when the font is installed here with a face whose metrics are known (its regular face at least). */
export const hasLocalFont = (name: string): boolean => !usesBundled(name) && !!LOCAL.get(localKey(name))?.regular;
/** Metrics of the installed face for this style; a bold or italic face the font does not have is the regular one: it is laid out with the regular advances and drawn synthesised (emboldened, slanted), as Access and Windows do. */
export function localMetrics(name: string, bold: boolean, italic: boolean): FontMetrics | undefined {
  if (usesBundled(name)) return undefined;
  const f = LOCAL.get(localKey(name));
  const k = f && pickStyle(f, bold, italic);
  return f && k ? f[k] : undefined;
}
/** The style of the installed font that stands for the one asked: the face itself, else the nearest that exists, else the regular face. */
function pickStyle(f: Partial<Record<FontStyleKey, FontMetrics>>, bold: boolean, italic: boolean): FontStyleKey | undefined {
  const want: FontStyleKey = bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular';
  if (f[want]) return want;
  if (bold && italic) { if (f.bold) return 'bold'; if (f.italic) return 'italic'; }
  return f.regular ? 'regular' : undefined;
}
/** What the system has to make up when the installed font lacks the face asked for: Windows and Access draw it emboldened (one pixel wider per
 *  character: layout counts that pixel) and slanted (no change of width). */
export function localSynthesis(name: string, bold: boolean, italic: boolean): { bold: boolean; italic: boolean } {
  const f = usesBundled(name) ? undefined : LOCAL.get(localKey(name));
  const k = f && pickStyle(f, bold, italic);
  return { bold: !!k && bold && k !== 'bold' && k !== 'boldItalic', italic: !!k && italic && k !== 'italic' && k !== 'boldItalic' };
}

/** The `font-family` of a report: the installed font first when its metrics are known (the layout used them), then the bundled
 *  family that stands in for it, as Chromium falls back for a character the font lacks. */
export function reportFontFamily(name: string): string {
  const bundled = cssString(cssFamily(embeddedFamily(name)));
  return hasLocalFont(name) ? `${cssString(name.trim())},${bundled}` : bundled;
}

export function fontFile(family: string, bold: boolean, italic: boolean): string {
  const key: FontStyleKey = bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular';
  return FONT_FILES[embeddedFamily(family)]![key];
}

/** A CSS string: quote, backslash and control characters escaped, so a value never leaves it. */
export const cssString = (s: string): string => `"${s.replace(/["\\\u0000-\u001f\u007f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;

/** @font-face rules for the faces used, each once; baseUrl ends with '/' (e.g. 'fonts/'), quoted: spaces and parentheses work. */
export function fontFaceCss(faces: { family: string; bold: boolean; italic: boolean }[], baseUrl: string): string {
  const rules = new Map<string, string>();
  for (const { family, bold, italic } of faces) {
    const file = fontFile(family, bold, italic);
    rules.set(file, `@font-face{font-family:"${cssFamily(embeddedFamily(family))}";src:url(${cssString(baseUrl + file)}) format("truetype");`
      + `font-weight:${bold ? 700 : 400};font-style:${italic ? 'italic' : 'normal'}}`);
  }
  return [...rules.values()].join('\n');
}

// --- Reading the faces a report needs before it is laid out (the desktop's renderer sets the loader) ---

let localLoader: ((names: string[]) => Promise<void>) | undefined;
export const setLocalFontLoader = (f: ((names: string[]) => Promise<void>) | undefined): void => { localLoader = f; };
/** Makes the metrics of these installed fonts known (no-op in a browser, on the server, or for a font the computer lacks). Never throws. */
export const loadLocalFonts = (names: string[]): Promise<void> => (localLoader && names.length ? localLoader(names).catch(() => {}) : Promise.resolve());

/** The font names a document or a layout specification holds: every `font: { name }` (a font as typed), at any depth. */
export function fontNamesIn(value: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 12 || typeof value !== 'object' || value === null) return out;
  if (Array.isArray(value)) { for (const v of value) fontNamesIn(v, out, depth + 1); return out; }
  for (const [k, v] of Object.entries(value)) {
    if (k === 'font' && typeof v === 'object' && v !== null && typeof (v as { name?: unknown }).name === 'string') out.add((v as { name: string }).name);
    else fontNamesIn(v, out, depth + 1);
  }
  return out;
}
