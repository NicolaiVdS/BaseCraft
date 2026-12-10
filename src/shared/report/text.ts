// Mesure et coupure du texte des états (pur) : somme des avances de font-metrics.json, jamais canvas.measureText.
// Le navigateur dessine les lignes telles quelles : chaque ligne porte déjà les caractères à dessiner (C12).
import { metricsOf, type FontMetrics } from '../font-metrics';
import { fontFile, localMetrics, localSynthesis } from '../fonts';
import type { FontSpec } from './types';

const SHY = '­', NNBSP = ' ', THIN = ' ', NBSP = ' ';

/** Default-ignorable code points (zero-width spaces and joiners, variation selectors, BOM): zero width in every face. */
const IGNORABLE = /^[​-‏⁠-⁯︀-️﻿]$/;

interface Face { m: FontMetrics; adv: Map<number, number> /* code point → advance in font units */; px?: boolean /* installed font: advances are whole pixels */ }
/** Where a line ends: `end` is the index after its last drawn character, `next` where the following line starts. */
interface Break { end: number; next: number; hyphen: boolean /* a soft hyphen: draw '-' at the end */ }

const faces = new Map<string, Face>();
const faceOf = (m: FontMetrics): Face => {
  const adv = new Map<number, number>();
  for (const [first, a] of m.runs) a.forEach((u, k) => adv.set(first + k, u));
  return { m, adv };
};

/** Access lays text out in device pixels of the 600 dpi printer it exports PDF with (measured against Access 365: the advance
 *  of every glyph is a whole number of pixels of an em rounded to whole pixels, and a line is a whole number of pixels tall;
 *  25 to 28 line paragraphs in six fonts agree with it to 0.03 to 0.3 %, against 0.1 to 0.5 % with exact advances).
 *  An installed font is measured that way; the bundled fonts keep their exact metrics (Arial and the like are calibrated). */
const PX = 2.4; // twips per pixel at 600 dpi
const emPixels = (size: number): number => Math.round((size * 600) / 72);
const pixelFaces = new WeakMap<FontMetrics, Map<string, Face>>();
/** The installed face with every advance replaced by the font units that make `twips` a whole number of pixels; a bold the font lacks is
 *  made up by the system one pixel wider per character (Access 365: 24 lines of a paragraph in a font without bold break there). */
function pixelFace(m: FontMetrics, size: number, madeBold: boolean): Face {
  let bySize = pixelFaces.get(m);
  if (!bySize) pixelFaces.set(m, (bySize = new Map()));
  const key = `${size}${madeBold ? 'b' : ''}`;
  let f = bySize.get(key);
  if (!f) {
    const em = emPixels(size), perPx = (PX * m.upm) / (size * 20), adv = new Map<number, number>();
    for (const [first, a] of m.runs) a.forEach((u, k) => adv.set(first + k, (Math.round((u * em) / m.upm) + (madeBold ? 1 : 0)) * perPx));
    bySize.set(key, (f = { m, adv, px: true }));
  }
  return f;
}

/** What Access keeps free at the right of a text box when it breaks lines, over the border: 68 twips, the same without a border and with a
 *  one point one (the line breaks of six fonts agree with the 600 dpi model for 66 to 70, and Arial too), and 24 more for a bold the font
 *  lacks (one font measured: Ink Free, 128 to 139 in all). Installed fonts only, like the model. */
export const wrapInset = (font: FontSpec): number => (face(font).px ? 68 + (localSynthesis(font.name, font.bold, font.italic).bold ? 24 : 0) : 0);

/** Metric table of the installed face when its metrics were read (src/renderer/system-fonts.ts), else of the file `fontFile`
 *  picks for this font (a font the computer does not have measures as the bundled family of its generic kind). */
function face(font: FontSpec): Face {
  const local = localMetrics(font.name, font.bold, font.italic);
  if (local) return pixelFace(local, font.size, localSynthesis(font.name, font.bold, font.italic).bold);
  const file = fontFile(font.name, font.bold, font.italic);
  let f = faces.get(file);
  if (!f) faces.set(file, (f = faceOf(metricsOf(file))));
  return f;
}

/** Twips of `units` font units at this size, computed once per quantity so `measure` and `wrap` agree exactly. */
const twips = (units: number, font: FontSpec, m: FontMetrics): number => (units * font.size * 20) / m.upm;

/**
 * What is drawn for one code point and its advance: a tab is a space; a soft hyphen draws nothing (zero width, `wrap`
 * adds the hyphen when it breaks there); a default-ignorable code point is drawn as is at zero width; U+202F falls back
 * to U+2009 then U+00A0 when the face lacks it (C12); any other unmapped character is drawn as is, measured at 1 em and
 * reported once in `missing`.
 */
function glyph(ch: string, f: Face, missing: string[]): { draw: string; units: number } {
  if (ch === SHY) return { draw: '', units: 0 };
  if (IGNORABLE.test(ch)) return { draw: ch, units: 0 };
  if (ch === '\t') ch = ' ';
  else if (ch === NNBSP && !f.adv.has(0x202f)) ch = f.adv.has(0x2009) ? THIN : NBSP;
  const units = f.adv.get(ch.codePointAt(0)!);
  if (units !== undefined) return { draw: ch, units };
  if (!missing.includes(ch)) missing.push(ch);
  return { draw: ch, units: f.m.upm };
}

/** Width of one line of text in twips (not rounded), code point by code point; trailing spaces count. */
export function measure(text: string, font: FontSpec): { width: number; missing: string[] } {
  const f = face(font);
  const missing: string[] = [];
  let units = 0;
  for (const ch of text) units += glyph(ch, f, missing).units;
  return { width: twips(units, font, f.m), missing };
}

/** Line height in twips: ascender − descender + lineGap of the hhea table, rounded once. */
export function lineHeight(font: FontSpec): number {
  const { m, px } = face(font);
  if (px) return Math.round(Math.round(((m.ascender - m.descender + m.lineGap) * emPixels(font.size)) / m.upm) * PX);
  return Math.round(twips(m.ascender - m.descender + m.lineGap, font, m));
}

/**
 * Greedy line breaking into lines no wider than `width` twips. `\r\n`, `\n` and `\r` force a break; a line may break
 * after a space (a tab counts as one), after `-`, or at a soft hyphen (then `-` is drawn; one right after a space keeps
 * the space break), never at U+00A0 or U+202F; trailing spaces are dropped, and leading spaces that overflow with the
 * first character leave an empty line (spaces hang, as in CSS); a word wider than `width` is cut by character, one at
 * least per line; '' gives [].
 */
export function wrap(text: string, font: FontSpec, width: number): { lines: string[]; missing: string[] } {
  const lines: string[] = [];
  const missing: string[] = [];
  if (text === '') return { lines, missing };
  const f = face(font);
  const hyphen = glyph('-', f, missing).units;
  for (const para of text.split(/\r\n|\n|\r/)) {
    const g = [...para].map((ch) => glyph(ch, f, missing));
    let start = 0;
    for (;;) {
      let all = 0; // units of g[start..i], trailing spaces included
      let trim = 0; // units of g[start..end]
      let end = start; // index after the last visible character
      let opp: Break | null = null; // last break opportunity that fits
      let cut: Break | null = null;
      for (let i = start; i < g.length; i++) {
        const { draw, units } = g[i]!;
        if (draw === '') { // soft hyphen: an opportunity only when the drawn hyphen fits, and not right after a space
          if (end > start && all === trim && twips(trim + hyphen, font, f.m) <= width) opp = { end, next: i + 1, hyphen: true };
          continue;
        }
        if (draw === ' ') {
          all += units;
          if (end > start) opp = { end, next: i + 1, hyphen: false };
          continue;
        }
        if (units === 0 && all !== trim) continue; // zero width after spaces: kept only if a visible character follows
        if (all > 0 && twips(all + units, font, f.m) > width) { // all > 0: the first character with a width always fits
          cut = opp ?? { end, next: i, hyphen: false }; // no opportunity: cut the word before this character
          break;
        }
        all += units; trim = all; end = i + 1;
        if (draw === '-') opp = { end, next: end, hyphen: false };
      }
      const at = cut ?? { end, next: g.length, hyphen: false };
      lines.push(g.slice(start, at.end).map((x) => x.draw).join('') + (at.hyphen ? '-' : ''));
      if (!cut) break;
      start = at.next;
    }
  }
  return { lines, missing };
}
