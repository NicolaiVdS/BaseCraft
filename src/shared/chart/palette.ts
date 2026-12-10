// Couleurs et police d'un graphique (F4) : accents du thème du document, texte et grille du thème, fond transparent.
import { resolveColor, type ColorValue } from '../design/colors';
import { cssFamily, embeddedFamily, resolveThemeFont } from '../fonts';
import type { Mode, Theme } from '../design/theme';

export interface ChartPalette { series: string[]; text: string; grid: string; fontFamily: string; /** Famille CSS embarquée d'un nom de police du document (une non portable : Liberation Sans). */ font(name: string): string; /** Couleur propre à une série (ColorValue du document), résolue avec le thème et le mode. */ custom(c: ColorValue): string }

/** La série i prend l'accent 1 + i % 6 ; une police non embarquée est dessinée dans la famille embarquée de son genre (serif, mono, sans), jamais la police installée : un graphique mesure ses textes avec la famille embarquée ; la famille est le nom CSS embarqué (cssFamily). */
export function chartPalette(theme: Theme, mode: Mode): ChartPalette {
  const family = (name: string): string => cssFamily(embeddedFamily(resolveThemeFont(name, theme)));
  return {
    series: [1, 2, 3, 4, 5, 6].map((n) => resolveColor(`theme:accent${n}`, mode, 'transparent', theme)),
    text: resolveColor('theme:text', mode, 'transparent', theme),
    grid: resolveColor('theme:border', mode, 'transparent', theme),
    fontFamily: family('(Body)'), font: family,
    custom: (c) => resolveColor(c, mode, 'transparent', theme),
  };
}

/** True when a CSS color (#rrggbb, or the rgb()/rgba() a browser computes) is light enough for dark text; null when it cannot be read or is see-through. */
export function isLightColor(css: string): boolean | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(css.trim());
  const n = hex ? [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)) : /^rgba?\(/i.test(css.trim()) ? (css.match(/[\d.]+/g) ?? []).map(Number) : [];
  if (n.length < 3 || n.some((x) => !Number.isFinite(x)) || (n.length > 3 && !(n[3]! > 0.5))) return null;
  const lin = n.slice(0, 3).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]! > 0.4;
}
