// The macro designer's clipboard: the blocks as the XML text Access puts there (itemsToXml), on the system clipboard so that they go to and
// come from Access, a mail or a text editor. When the system clipboard is refused, the last blocks copied stay in memory.
import { itemsFromXml, itemsToXml } from '../../shared/macro/macro-xml';
import { dataItemsFromXml, dataItemsToXml } from '../../shared/macro/data-macro-xml';
import type { MacroItem } from '../../shared/macro/model';

let last: string | null = null;
/** `data`: a data macro's designer, whose blocks are those of Access's data macro XML. */
export async function copyBlocks(items: MacroItem[], data = false): Promise<void> {
  last = data ? dataItemsToXml(items) : itemsToXml(items);
  try { await navigator.clipboard.writeText(last); } catch { /* kept in memory */ }
}
/** The blocks on the clipboard (Access's XML); null when what is there is no macro XML. */
export async function pasteBlocks(data = false): Promise<MacroItem[] | null> {
  let text: string | null = null;
  try { text = await navigator.clipboard.readText(); } catch { text = last; }
  return data ? dataItemsFromXml(text ?? last ?? '') : itemsFromXml(text ?? last ?? '');
}
