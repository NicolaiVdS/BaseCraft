import { describe, expect, it } from 'vitest';
import { familiesOf, fontChoices, styleKey } from './shell/font-options';
import { visibleOptions } from './shell/combobox-model';

describe('installed font families', () => {
  it('lists each family once, A to Z, without vertical (@) or hidden (.) fonts', () => {
    expect(familiesOf([{ family: 'Verdana' }, { family: '@MS Gothic' }, { family: '.SF NS' }, { family: 'arial' }, { family: 'Arial' }, { family: 'Yu Gothic' }, { family: '游ゴシック' }, { family: 'Ärger' }, { family: ' ' }]))
      .toEqual(['Ärger', 'arial', 'Verdana', 'Yu Gothic', '游ゴシック']);
  });
  it('reads a style name as one of the four faces, other weights are left to CSS', () => {
    expect(['Regular', 'Bold', 'Italic', 'Bold Italic', 'Oblique', 'Bold Oblique', 'Light', 'Semibold'].map(styleKey)).toEqual(['regular', 'bold', 'italic', 'boldItalic', 'italic', 'boldItalic', undefined, undefined]);
  });
});

describe('font list options', () => {
  const t = ((k: string) => k) as never;
  const opts = fontChoices(['(Body)'], ['Arial', 'Segoe UI', 'Tahoma'], t);
  it('shows the theme fonts, the bundled ones, then every installed font, each in its own font', () => {
    expect(opts.map((o) => o.group).filter((g, i, a) => g !== a[i - 1])).toEqual(['app.fontsTheme', 'app.fontsBundled', 'app.fontsSystem']);
    expect(opts.find((o) => o.label === 'Segoe UI')!.font).toBe('Segoe UI');
    expect(opts.find((o) => o.label === 'Carlito')!.font).toBe('BC Carlito');
    expect(opts.filter((o) => o.label === 'Arial')).toHaveLength(1);   // an alias installed here is offered too
  });
  it('typing finds a font by its beginning', () => {
    expect(visibleOptions(opts, 'ta').map((o) => o.label)).toEqual(['Tahoma']);
    expect(visibleOptions(opts, 'seg').map((o) => o.label)).toEqual(['Segoe UI']);
    expect(visibleOptions(opts, 'body').map((o) => o.label)).toEqual(['(Body)']);   // a theme entry keeps the contains rule
  });
});
