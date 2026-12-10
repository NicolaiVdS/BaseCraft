// The look of a datasheet view: font, colours, cell effect, alignment, gridlines, the Glide theme built from them (moved out of DatasheetView.tsx).
import { GridCellKind, type DrawCellCallback } from '@glideapps/glide-data-grid';
import { useCallback, useMemo, useState } from 'react';
import { fontStack } from '../../shared/fonts';
import type { SheetLayout } from '../../shared/sheet-layout';
import { currentSettings } from '../settings-store';
import { currentBaseOptions } from '../shell/startup';
import { measureIn } from './datasheet-cells';
import { datasheetLook } from './datasheet-look';
import type { usePalette } from './grid-shared';

export function useSheetLook(palette: ReturnType<typeof usePalette>, settings0: ReturnType<typeof currentSettings>) {
  // Home › Text Formatting: this view's font (bold, italic, underline, size) over the Options' one, and the alignment picked per field.
  // Kept with the table or query (sheetLayout, with the other state below) when the « save layout? » question is answered Yes.
  const [fontOver, setFontOver] = useState<Partial<Pick<typeof settings0, 'datasheetFontSize' | 'datasheetFontWeight' | 'datasheetFontItalic' | 'datasheetFontUnderline'>>>({});
  // Font, font colour, background and gridline colours of this view (undefined: the theme's own)
  const [skin, setSkin] = useState<{ font?: string; text?: string; back?: string; grid?: string }>({});
  const [effect, setEffect] = useState<SheetLayout['cellEffect']>();   // Cell Effect of the table's layout (undefined: the Options' default)
  const shownEffect = effect ?? settings0.datasheetCellEffect, edge = shownEffect === 'flat' ? undefined : shownEffect;   // raised, sunken or flat (undefined)
  const [aligns, setAligns] = useState<Record<string, 'left' | 'center' | 'right'>>({});
  const look = useMemo(() => datasheetLook({ ...settings0, ...fontOver }), [settings0, fontOver]);
  const [gridlines, setGridlines] = useState({ horizontal: look.horizontal, vertical: look.vertical }); // Quadrillage (ribbon): this view's lines
  const checkTruncated = useMemo(() => currentBaseOptions().checkTruncatedNumbers, []); // read when the view opens (R13)
  const fontName = skin.font ?? (settings0.datasheetFontName || undefined);   // the layout's font, else Options' default font
  const fontFamily = fontName ? fontStack(fontName) : palette.theme.fontFamily;
  const measure = useMemo(() => measureIn(`${look.fontStyle} ${fontFamily}`), [look, fontFamily]);
  // the layout's colours, else the Options' default ones (an empty default: the theme's own)
  const text = skin.text ?? (settings0.datasheetFontColor || undefined), back = skin.back ?? (settings0.datasheetBackColor || undefined), grid = skin.grid ?? (settings0.datasheetGridColor || undefined);
  const alt = settings0.datasheetAltBackColor || undefined;
  const theme = useMemo(() => ({
    ...palette.theme, baseFontStyle: look.fontStyle, editorFontSize: `${look.fontPx}px`, fontFamily,
    ...(text ? { textDark: text } : {}),
    ...(back ? { bgCell: back, bgCellMedium: back } : {}),
    ...(grid ? { borderColor: grid, horizontalBorderColor: grid } : {}),
    ...(gridlines.horizontal ? {} : { horizontalBorderColor: back ?? palette.theme.bgCell }),
  }), [palette, look, gridlines.horizontal, text, back, grid, fontFamily]);
  // Underline (O2 R12): Glide draws the cell, then a 1 px line under the text of a Text cell. ponytail: one line, no wrapping of long text
  const drawUnderline = useCallback<DrawCellCallback>(({ ctx, cell, theme: th, rect }, draw) => {
    draw();
    if (edge) { // 3-D edges: light on top and left, dark below and right (Sunken: the other way round)
      const [tl, br] = edge === 'raised' ? ['#ffffff', '#6b6b6b'] : ['#6b6b6b', '#ffffff'];
      ctx.fillStyle = tl; ctx.fillRect(rect.x, rect.y, rect.width, 1); ctx.fillRect(rect.x, rect.y, 1, rect.height);
      ctx.fillStyle = br; ctx.fillRect(rect.x, rect.y + rect.height - 1, rect.width, 1); ctx.fillRect(rect.x + rect.width - 1, rect.y, 1, rect.height);
    }
    if (!look.underline) return;
    if (cell.kind !== GridCellKind.Text || !cell.displayData) return;
    ctx.font = `${th.baseFontStyle} ${th.fontFamily}`;
    const w = Math.min(ctx.measureText(cell.displayData).width, rect.width - 2 * th.cellHorizontalPadding);
    const x = cell.contentAlign === 'right' ? rect.x + rect.width - th.cellHorizontalPadding - w
      : cell.contentAlign === 'center' ? rect.x + (rect.width - w) / 2 : rect.x + th.cellHorizontalPadding;
    ctx.fillStyle = th.textDark;
    ctx.fillRect(Math.round(x), Math.round(rect.y + rect.height / 2 + look.fontPx / 2), Math.round(w), 1);
  }, [look, edge]);
  return { alt, fontOver, setFontOver, skin, setSkin, effect, setEffect, shownEffect, edge, aligns, setAligns, look, gridlines, setGridlines, checkTruncated, fontFamily, measure, theme, drawUnderline };
}
