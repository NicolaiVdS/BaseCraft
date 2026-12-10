import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clearLocalFaces, registerLocalFace, type FontStyleKey } from '../fonts';
import { readInstalledFont } from '../ttf';
import { lineHeight, wrap, wrapInset } from './text';
import fixture from './fixtures/access-wrap-lines.json';

// Where Access 365 breaks one 212 word paragraph (accents, hyphens, long words) in a growing text box of 7200 twips: BaseCraft breaks the same lines with the
// installed font. The expected lines come from Access's PDF export; the fonts are the computer's own (nothing is committed): skipped where one is missing.
const DIR = 'C:/Windows/Fonts/';
const FILES: Record<string, Partial<Record<FontStyleKey, string>>> = {
  'Segoe UI': { regular: 'segoeui.ttf', bold: 'segoeuib.ttf', italic: 'segoeuii.ttf', boldItalic: 'segoeuiz.ttf' },
  Tahoma: { regular: 'tahoma.ttf', bold: 'tahomabd.ttf' },
  Verdana: { regular: 'verdana.ttf', bold: 'verdanab.ttf', italic: 'verdanai.ttf', boldItalic: 'verdanaz.ttf' },
  Georgia: { regular: 'georgia.ttf', bold: 'georgiab.ttf', italic: 'georgiai.ttf', boldItalic: 'georgiaz.ttf' },
  'Ink Free': { regular: 'Inkfree.ttf' },
};
const have = process.platform === 'win32' && Object.values(FILES).every((s) => Object.values(s).every((f) => existsSync(DIR + f)));

describe.skipIf(!have)('line breaks against Access 365', () => {
  for (const f of fixture.fonts) {
    it(`${f.name} ${f.size}${f.bold ? ' bold' : ''}${f.italic ? ' italic' : ''}: the same ${f.lines.length} lines`, () => {
      clearLocalFaces();
      try {
        for (const [fam, styles] of Object.entries(FILES)) for (const [k, file] of Object.entries(styles)) registerLocalFace(fam, k as FontStyleKey, readInstalledFont(new Uint8Array(readFileSync(DIR + file))));
        const font = { name: f.name, size: f.size, bold: f.bold, italic: f.italic, underline: false } as never;
        const { lines } = wrap(fixture.text, font, fixture.width - 2 * fixture.border - wrapInset(font));
        expect(lines.map((l) => l.replace(/ /g, ' ').trimEnd())).toEqual(f.lines);
        expect(lineHeight(font)).toBeGreaterThan(0);
      } finally { clearLocalFaces(); }
    });
  }
});
