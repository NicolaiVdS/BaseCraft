// The options of every font list: the theme's fonts, the bundled ones (the same on every computer), then every font of this computer
// A to Z, each name drawn in its own font. Typing finds a name by its beginning.
import type { TFunction } from 'i18next';
import { cssFamily, EMBEDDED_FONTS, fontFaceCss, type FontStyleKey } from '../../shared/fonts';
import type { ComboOption } from './combobox-model';

let faces = false;
/** The regular face of each bundled family, declared once (under « BC … ») so the list can draw their names. */
function declareBundledFaces(): void {
  if (faces || typeof document === 'undefined') return;
  faces = true;
  const el = document.createElement('style');
  el.textContent = fontFaceCss(EMBEDDED_FONTS.map(({ family }) => ({ family, bold: false, italic: false })), 'fonts/');
  document.head.append(el);
}

export function fontChoices(themeLabels: string[], installed: string[], t: TFunction): ComboOption[] {
  declareBundledFaces();
  const theme = t('app.fontsTheme'), bundled = t('app.fontsBundled'), system = t('app.fontsSystem');
  return [
    ...themeLabels.map((label, i): ComboOption => ({ id: `t${i}`, label, group: theme })),
    ...EMBEDDED_FONTS.map((f, i): ComboOption => ({ id: `b${i}`, label: f.family, group: bundled, font: cssFamily(f.family), byStart: true })),
    ...installed.map((family, i): ComboOption => ({ id: `s${i}`, label: family, group: system, font: family, byStart: true })),
  ];
}

/** The face of a style name ('Regular', 'Bold Italic', 'Oblique'...); undefined for any other weight (Light, Semibold...): CSS picks those by weight. */
export function styleKey(style: string): FontStyleKey | undefined {
  const s = style.trim().toLowerCase();
  if (/^(regular|normal|roman|book|standard)$/.test(s)) return 'regular';
  if (s === 'bold') return 'bold';
  if (/^(italic|oblique|slanted)$/.test(s)) return 'italic';
  if (/^bold (italic|oblique)$/.test(s)) return 'boldItalic';
  return undefined;
}

/** Families once each, A to Z, without the vertical variants (@...) and the hidden system fonts (macOS: a leading dot). */
export function familiesOf(faces: { family: string }[]): string[] {
  const seen = new Map<string, string>();
  for (const { family } of faces) {
    const f = family.trim();
    if (f && !f.startsWith('@') && !f.startsWith('.') && !seen.has(f.toLowerCase())) seen.set(f.toLowerCase(), f);
  }
  return [...seen.values()].sort(new Intl.Collator(undefined, { sensitivity: 'base' }).compare);
}

