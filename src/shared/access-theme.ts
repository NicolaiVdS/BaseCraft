// The theme of an Access database as its forms and reports use it (research). A control linked to the theme (ThemeFontIndex, or a
// <X>ThemeColorIndex, of 0 or more) shows the theme's font or colour whatever font name or colour is stored with it: the stored one
// can date from an earlier theme, and a copy into another database rewrites it for that database's theme.
// Measured on Access 16: docs/analyse-access/form-blobs-theme.md. Pure module.

export interface AccessTheme {
  /** The headings font and the body font (ThemeFontIndex 0 and 1). */
  fonts: readonly [string, string]
  /** The 12 colours as `rrggbb`, in the order of Access's index: text 1, background 1, text 2, background 2, accents 1 to 6,
   *  hyperlink, followed hyperlink. */
  colors: readonly string[]
}

type Rgb = [number, number, number]; // 0 to 1
function toHsl([r, g, b]: Rgb): Rgb {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl([h, s, l]: Rgb): Rgb {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const part = (t: number): number => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
  };
  return [part(h + 1 / 3), part(h), part(h - 1 / 3)];
}

/** The colour Access shows for the theme colour `hex` (`rrggbb`) with a tint and a shade (percent; 100: none), as the number
 *  Access gives a colour (red in the low byte). The colour's lightness (hue and saturation kept) goes towards white by the
 *  tint; the shade, towards black, only counts when there is no tint. null: not a colour, or a tint or shade outside 0 to 100.
 *  ponytail: Access rounds its own way. A half goes down here: that is Access's value for black and white at 50 (the greys real
 *  forms use most) and for 651 of the 696 measured values; the others differ by 1 on a channel. */
export function accessThemeColor(hex: string, tint = 100, shade = 100): number | null {
  if (!/^[0-9a-fA-F]{6}$/.test(hex) || !(tint >= 0 && tint <= 100) || !(shade >= 0 && shade <= 100)) return null;
  const [h, s, l] = toHsl([0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb);
  const light = tint < 100 ? l * tint / 100 + (1 - tint / 100) : l * shade / 100;
  const [r, g, b] = fromHsl([h, s, light]).map((x) => Math.min(255, Math.max(0, Math.ceil(x * 255 - 0.5))));   // max(0, -0) is 0
  return r! + g! * 256 + b! * 65536;
}

type Value = number | string | undefined;
/** What the theme says of the property `name` of an object, `get` giving the object's other properties (inherited ones too):
 *  the theme's font for FontName, the theme's colour for a `<X>Color`; undefined when the property is not linked to the theme. */
export function accessThemed(theme: AccessTheme, name: string, get: (name: string) => Value): number | string | undefined {
  if (name === 'FontName') {
    const i = get('ThemeFontIndex');
    return i === 0 || i === 1 ? theme.fonts[i] : undefined;
  }
  if (!name.endsWith('Color')) return undefined;
  const base = name.slice(0, -5);
  const i = get(`${base}ThemeColorIndex`);
  const hex = typeof i === 'number' && Number.isInteger(i) && i >= 0 ? theme.colors[i] : undefined;
  if (hex === undefined) return undefined;
  const pct = (v: Value): number => (v === undefined ? 100 : typeof v === 'number' ? v : NaN);   // NaN: refused below
  return accessThemeColor(hex, pct(get(`${base}Tint`)), pct(get(`${base}Shade`))) ?? undefined;
}
