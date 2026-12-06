// Size > To Fit (Arrange): a label or a button takes the size of its caption, a text box the height of one line of its font; the
// text is measured with the embedded font metrics (the reports' own measure), as Access measures it with the font.
// ponytail: the paddings are close to Access's (a Calibri 11 label, button and text box) but not measured on every font;
// add a measured table when a divergence is reported.
import type { ControlDef } from '../../shared/design/model';
import { effectiveProp } from '../../shared/design/properties';
import type { Theme } from '../../shared/design/theme';
import { resolveFont } from '../../shared/fonts';
import { lineHeight, measure } from '../../shared/report/text';
import type { FontSpec } from '../../shared/report/types';

/** Twips added around the text: [horizontal, vertical] (both sides together). */
const PAD: Partial<Record<ControlDef['kind'], [number, number]>> = { label: [100, 60], commandButton: [300, 140], toggleButton: [300, 140], textBox: [0, 70] };

/** The size the control takes to fit its text (twips); a part left out stays as it is. null: not a kind that fits (or no caption). */
export function fitSize(c: ControlDef, docKind: 'form' | 'report', theme?: Theme): { width?: number; height?: number } | null {
  const pad = PAD[c.kind];
  if (!pad) return null;
  const prop = (n: string) => effectiveProp(c.props, n, c.kind, docKind);
  const font: FontSpec = { name: resolveFont(String(prop('FontName')), theme).family, size: Number(prop('FontSize')), bold: prop('FontWeight') === 'bold',
    italic: prop('FontItalic') === true, underline: prop('FontUnderline') === true };
  const line = lineHeight(font);
  if (c.kind === 'textBox') return { height: line + pad[1] };   // Access fits a text box's height only
  const caption = String(prop('Caption') ?? '').replace(/&(.?)/g, '$1');   // the access key marker is not drawn (&& is one &)
  if (!caption) return null;
  const lines = caption.split(/\r\n|\n|\r/);
  const width = Math.max(...lines.map((l) => measure(l, font).width));
  return { width: Math.ceil(width) + pad[0], height: lines.length * line + pad[1] };
}
